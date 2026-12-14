import { Router } from "express";
import { and, desc, eq, like, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { inventoryItems, orderItems, orders, phoneModels } from "../../db/schema";
import {
  MESSAGES,
  createOrderInputSchema,
  normalizeImei,
  scanImeiInputSchema,
  todayIsoDate,
} from "../../../src/lib/validation";
import { badRequest, conflict, notFound, parseBody, parseId } from "../errors";
import { buildOrderDetail, round2 } from "../orderData";
import { buildInvoicePayload } from "../orderData";

export const ordersRouter = Router();

ordersRouter.get("/orders", (_req, res) => {
  const rows = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: orders.customerName,
      customerContact: orders.customerContact,
      createdAt: orders.createdAt,
      status: orders.status,
      itemCount: sql<number>`coalesce((select sum(quantity) from order_items where order_items.order_id = ${orders.id}), 0)`,
      imeiCount: sql<number>`(select count(*) from inventory_items where inventory_items.order_id = ${orders.id})`,
      total: sql<number>`coalesce((select sum(quantity * unit_price) from order_items where order_items.order_id = ${orders.id}), 0)`,
    })
    .from(orders)
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .all();

  res.json(
    rows.map((row) => ({
      ...row,
      itemCount: Number(row.itemCount),
      imeiCount: Number(row.imeiCount),
      total: round2(Number(row.total)),
    })),
  );
});

ordersRouter.get("/orders/next-number", (_req, res) => {
  const prefix = `ORD-${todayIsoDate().replace(/-/g, "")}-`;
  const rows = db
    .select({ orderNumber: orders.orderNumber })
    .from(orders)
    .where(like(orders.orderNumber, `${prefix}%`))
    .all();

  let highest = 0;
  for (const row of rows) {
    const suffix = Number(row.orderNumber.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > highest) highest = suffix;
  }

  res.json({ orderNumber: `${prefix}${String(highest + 1).padStart(3, "0")}` });
});

ordersRouter.post("/orders", (req, res) => {
  const input = parseBody(createOrderInputSchema, req.body);

  const existing = db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.orderNumber, input.orderNumber))
    .get();

  if (existing) {
    throw conflict(
      MESSAGES.orderNumberTaken,
      "ORDER_NUMBER_TAKEN",
      "orderNumber",
    );
  }

  const contact =
    input.customerContact && input.customerContact.trim().length > 0
      ? input.customerContact.trim()
      : null;

  const created = db
    .insert(orders)
    .values({
      orderNumber: input.orderNumber,
      customerName: input.customerName,
      customerContact: contact,
      createdAt: new Date().toISOString(),
      status: "draft",
    })
    .returning()
    .get();

  res.status(201).json(buildOrderDetail(created.id));
});

ordersRouter.get("/orders/:id", (req, res) => {
  const id = parseId(req.params.id, "order id");
  const detail = buildOrderDetail(id);
  if (!detail) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(detail);
});

ordersRouter.post("/orders/:id/scan", (req, res) => {
  const orderId = parseId(req.params.id, "order id");
  const body = parseBody(scanImeiInputSchema, req.body);
  const imei = normalizeImei(body.imei);

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }

    if (!/^\d{15}$/.test(imei)) {
      throw badRequest(MESSAGES.imeiFormat, "imei");
    }

    const item = tx
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.imei, imei))
      .get();

    if (!item) {
      throw notFound(MESSAGES.imeiNotFound, "IMEI_NOT_FOUND");
    }
    if (item.orderId === orderId) {
      throw conflict(MESSAGES.imeiAlreadyInOrder, "IMEI_IN_ORDER", "imei");
    }
    if (item.status === "sold" || item.orderId !== null) {
      throw conflict(MESSAGES.imeiSold, "IMEI_SOLD", "imei");
    }

    const model = tx
      .select({ id: phoneModels.id, unitPrice: phoneModels.unitPrice })
      .from(phoneModels)
      .where(eq(phoneModels.id, item.phoneModelId))
      .get();
    if (!model) throw badRequest(MESSAGES.modelNotFound, "phoneModelId");

    const nowIso = new Date().toISOString();

    tx.update(inventoryItems)
      .set({ status: "sold", soldAt: nowIso, orderId })
      .where(
        and(
          eq(inventoryItems.id, item.id),
          eq(inventoryItems.status, "in_stock"),
        ),
      )
      .run();

    const existingLine = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.phoneModelId, item.phoneModelId),
        ),
      )
      .get();

    if (existingLine) {
      tx.update(orderItems)
        .set({ quantity: existingLine.quantity + 1 })
        .where(eq(orderItems.id, existingLine.id))
        .run();
    } else {
      tx.insert(orderItems)
        .values({
          orderId,
          phoneModelId: item.phoneModelId,
          quantity: 1,
          // Snapshot the price at the moment the model first enters the order.
          unitPrice: model.unitPrice,
        })
        .run();
    }
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.delete("/orders/:id/items/:inventoryItemId", (req, res) => {
  const orderId = parseId(req.params.id, "order id");
  const inventoryItemId = parseId(req.params.inventoryItemId, "inventory item id");

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }

    const item = tx
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.id, inventoryItemId))
      .get();

    if (!item || item.orderId !== orderId) {
      throw notFound(
        "That IMEI is not part of this order.",
        "ITEM_NOT_IN_ORDER",
      );
    }

    tx.update(inventoryItems)
      .set({ status: "in_stock", soldAt: null, orderId: null })
      .where(eq(inventoryItems.id, item.id))
      .run();

    const line = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.phoneModelId, item.phoneModelId),
        ),
      )
      .get();

    if (line) {
      if (line.quantity <= 1) {
        tx.delete(orderItems).where(eq(orderItems.id, line.id)).run();
      } else {
        tx.update(orderItems)
          .set({ quantity: line.quantity - 1 })
          .where(eq(orderItems.id, line.id))
          .run();
      }
    }
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.post("/orders/:id/pack", (req, res) => {
  const orderId = parseId(req.params.id, "order id");

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    if (order.status === "packed") {
      throw conflict("This order is already marked as packed.", "ORDER_ALREADY_PACKED");
    }

    const total = tx
      .select({ total: sql<number>`coalesce(sum(quantity), 0)` })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .get();

    if (!total || Number(total.total) <= 0) {
      throw badRequest(
        "Add at least one IMEI before marking the order as packed.",
        "items",
      );
    }

    tx.update(orders).set({ status: "packed" }).where(eq(orders.id, orderId)).run();
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.post("/orders/:id/invoice", (req, res) => {
  const orderId = parseId(req.params.id, "order id");

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict("This order has already been invoiced.", "ORDER_ALREADY_INVOICED");
    }
    if (order.status !== "packed") {
      throw conflict(
        "Only packed orders can be invoiced. Mark the order as packed first.",
        "ORDER_NOT_PACKED",
      );
    }

    const lines = tx
      .select({ quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .all();

    const totalUnits = lines.reduce((sum, line) => sum + line.quantity, 0);
    if (totalUnits <= 0) {
      throw badRequest("An order cannot be invoiced without any items.", "items");
    }

    tx.update(orders)
      .set({ status: "invoiced" })
      .where(eq(orders.id, orderId))
      .run();
  });

  const invoice = buildInvoicePayload(orderId);
  if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(invoice);
});
