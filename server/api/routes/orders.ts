import { Router } from "express";
import { and, asc, desc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  customers,
  inventoryItems,
  invoices,
  orderItems,
  orders,
  phoneModels,
} from "../../db/schema";
import {
  MESSAGES,
  ORDER_STATUSES,
  createOrderInputSchema,
  normalizeImei,
  scanBatchInputSchema,
  scanImeiInputSchema,
  todayIsoDate,
} from "../../../src/lib/validation";
import {
  badRequest,
  conflict,
  notFound,
  parseBody,
  parseId,
} from "../errors";
import { buildInvoicePayload, buildOrderDetail, round2 } from "../orderData";
import { logAudit } from "../audit";
import { currentUser, requireAuth } from "../middleware/auth";
import { nextInvoiceNumber } from "../../db/invoiceNumber";
import {
  combine,
  dateRangeFilter,
  firstString,
  offsetOf,
  paged,
  parseListQuery,
  positiveIntParam,
  resolveSort,
  textMatch,
} from "../query";

export const ordersRouter = Router();

// Every signed-in role can work with orders (employees pack and invoice them).
ordersRouter.use("/orders", requireAuth);

ordersRouter.get("/orders", (req, res) => {
  const list = parseListQuery(req);
  const statusRaw = firstString(req.query.status).trim();
  const customerId = positiveIntParam(req.query.customerId);

  const filters = combine([
    textMatch(list.q, [
      orders.orderNumber,
      invoices.invoiceNumber,
      customers.name,
      customers.phone,
      customers.email,
    ]),
    statusRaw === "open"
      ? inArray(orders.status, ["draft", "packed"])
      : statusRaw && (ORDER_STATUSES as readonly string[]).includes(statusRaw)
        ? eq(orders.status, statusRaw)
        : undefined,
    customerId ? eq(orders.customerId, customerId) : undefined,
    dateRangeFilter(orders.createdAt, list),
  ]);

  const sort = resolveSort(
    {
      createdAt: orders.createdAt,
      orderNumber: orders.orderNumber,
      status: orders.status,
      customer: customers.name,
    },
    req,
    "createdAt",
    "desc",
  );

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(filters)
    .get();

  const rows = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerId: orders.customerId,
      customerName: customers.name,
      customerContactPerson: customers.contactPerson,
      customerPhone: customers.phone,
      customerEmail: customers.email,
      createdAt: orders.createdAt,
      status: orders.status,
      invoiceNumber: invoices.invoiceNumber,
      itemCount: sql<number>`coalesce((select sum(quantity) from order_items where order_items.order_id = ${orders.id}), 0)`,
      imeiCount: sql<number>`(select count(*) from inventory_items where inventory_items.order_id = ${orders.id})`,
      total: sql<number>`coalesce((select sum(quantity * unit_price) from order_items where order_items.order_id = ${orders.id}), 0)`,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(orders.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  const items = rows.map((row) => ({
    ...row,
    invoiceNumber: row.invoiceNumber ?? null,
    itemCount: Number(row.itemCount),
    imeiCount: Number(row.imeiCount),
    total: round2(Number(row.total)),
  }));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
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
  const actor = currentUser(req);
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

  const customer = db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(eq(customers.id, input.customerId))
    .get();
  if (!customer) {
    throw badRequest("Select an existing customer.", "customerId");
  }

  const created = db
    .insert(orders)
    .values({
      orderNumber: input.orderNumber,
      customerId: customer.id,
      createdAt: new Date().toISOString(),
      status: "draft",
    })
    .returning()
    .get();

  logAudit({
    userId: actor.id,
    action: "order.create",
    entityType: "order",
    entityId: created.id,
    details: {
      orderNumber: created.orderNumber,
      customerId: customer.id,
      customerName: customer.name,
    },
  });

  res.status(201).json(buildOrderDetail(created.id));
});

ordersRouter.get("/orders/:id", (req, res) => {
  const id = parseId(req.params.id, "order id");
  const detail = buildOrderDetail(id);
  if (!detail) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(detail);
});

ordersRouter.post("/orders/:id/scan", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const body = parseBody(scanImeiInputSchema, req.body);
  const imei = normalizeImei(body.imei);

  let scannedItemId = 0;
  let orderNumber = "";

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    orderNumber = order.orderNumber;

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
      .select({
        id: phoneModels.id,
        unitPrice: phoneModels.unitPrice,
      })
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

    scannedItemId = item.id;
  });

  logAudit({
    userId: actor.id,
    action: "inventory.status_change",
    entityType: "inventory_item",
    entityId: scannedItemId,
    details: {
      imei,
      from: "in_stock",
      to: "sold",
      orderId,
      orderNumber,
    },
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.post("/orders/:id/scan-batch", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const body = parseBody(scanBatchInputSchema, req.body);

  type BatchOutcome = {
    input: string;
    imei: string;
    ok: boolean;
    message?: string;
    inventoryItemId?: number;
  };
  const outcomes: BatchOutcome[] = [];
  let orderNumber = "";

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    orderNumber = order.orderNumber;
    const nowIso = new Date().toISOString();
    const seenInBatch = new Set<number>();

    for (const rawValue of body.imeis) {
      const raw = String(rawValue ?? "");
      const imei = normalizeImei(raw);

      if (!/^\d{15}$/.test(imei)) {
        outcomes.push({ input: raw, imei, ok: false, message: MESSAGES.imeiFormat });
        continue;
      }

      const item = tx
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.imei, imei))
        .get();

      if (!item) {
        outcomes.push({ input: raw, imei, ok: false, message: MESSAGES.imeiNotFound });
        continue;
      }
      if (item.orderId === orderId || seenInBatch.has(item.id)) {
        outcomes.push({
          input: raw,
          imei,
          ok: false,
          message: MESSAGES.imeiAlreadyInOrder,
        });
        continue;
      }
      if (item.status === "sold" || item.orderId !== null) {
        outcomes.push({ input: raw, imei, ok: false, message: MESSAGES.imeiSold });
        continue;
      }

      const model = tx
        .select({ id: phoneModels.id, unitPrice: phoneModels.unitPrice })
        .from(phoneModels)
        .where(eq(phoneModels.id, item.phoneModelId))
        .get();
      if (!model) {
        outcomes.push({ input: raw, imei, ok: false, message: MESSAGES.modelNotFound });
        continue;
      }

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
            unitPrice: model.unitPrice,
          })
          .run();
      }

      seenInBatch.add(item.id);
      outcomes.push({ input: raw, imei, ok: true, inventoryItemId: item.id });
    }
  });

  const addedEntries = outcomes.filter((entry) => entry.ok);
  for (const entry of addedEntries) {
    logAudit({
      userId: actor.id,
      action: "inventory.status_change",
      entityType: "inventory_item",
      entityId: entry.inventoryItemId,
      details: {
        imei: entry.imei,
        from: "in_stock",
        to: "sold",
        orderId,
        orderNumber,
        batch: true,
      },
    });
  }
  logAudit({
    userId: actor.id,
    action: "order.scan_batch",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber,
      attempted: outcomes.length,
      added: addedEntries.length,
      rejected: outcomes.length - addedEntries.length,
    },
  });

  res.json({
    added: addedEntries.length,
    rejected: outcomes.length - addedEntries.length,
    results: outcomes.map((entry) => ({
      input: entry.input,
      imei: entry.imei,
      ok: entry.ok,
      message: entry.message,
    })),
  });
});

ordersRouter.delete("/orders/:id/items/:inventoryItemId", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const inventoryItemId = parseId(req.params.inventoryItemId, "inventory item id");

  let removedImei = "";
  let orderNumber = "";

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    orderNumber = order.orderNumber;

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
    removedImei = item.imei;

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

  logAudit({
    userId: actor.id,
    action: "inventory.status_change",
    entityType: "inventory_item",
    entityId: inventoryItemId,
    details: {
      imei: removedImei,
      from: "sold",
      to: "in_stock",
      orderId,
      orderNumber,
    },
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.post("/orders/:id/pack", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  let orderNumber = "";

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    if (order.status === "packed") {
      throw conflict("This order is already marked as packed.", "ORDER_ALREADY_PACKED");
    }
    orderNumber = order.orderNumber;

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

  logAudit({
    userId: actor.id,
    action: "order.pack",
    entityType: "order",
    entityId: orderId,
    details: { orderNumber },
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.post("/orders/:id/invoice", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  let orderNumber = "";
  let invoiceNumber = "";
  let totalUnits = 0;
  let grandTotal = 0;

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
    orderNumber = order.orderNumber;

    const lines = tx
      .select({ quantity: orderItems.quantity, unitPrice: orderItems.unitPrice })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .all();

    totalUnits = lines.reduce((sum, line) => sum + line.quantity, 0);
    if (totalUnits <= 0) {
      throw badRequest("An order cannot be invoiced without any items.", "items");
    }
    grandTotal = round2(
      lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
    );

    const now = new Date();
    invoiceNumber = nextInvoiceNumber(tx, now);
    tx.insert(invoices)
      .values({
        orderId,
        invoiceNumber,
        totalUnits,
        grandTotal,
        createdAt: now.toISOString(),
        createdBy: actor.id,
      })
      .run();

    tx.update(orders)
      .set({ status: "invoiced" })
      .where(eq(orders.id, orderId))
      .run();
  });

  logAudit({
    userId: actor.id,
    action: "order.invoice",
    entityType: "order",
    entityId: orderId,
    details: { orderNumber, invoiceNumber, totalUnits, grandTotal },
  });

  const invoice = buildInvoicePayload(orderId);
  if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(invoice);
});
