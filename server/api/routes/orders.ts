import { Router } from "express";
import { and, asc, desc, eq, like, sql } from "drizzle-orm";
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
  orderCustomerUpdateInputSchema,
  orderItemInputSchema,
  orderItemUpdateInputSchema,
  todayIsoDate,
} from "../../../src/lib/validation";
import {
  badRequest,
  conflict,
  notFound,
  parseBody,
  parseId,
} from "../errors";
import { buildOrderDetail } from "../orderData";
import { availableInStockForType, stockOptionsForOrder } from "../stock";
import { logAudit } from "../audit";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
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

// Orders management is admin/manager only. Employees use /packing/orders.
ordersRouter.use("/orders", requireAuth, requireManager);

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
    statusRaw && (ORDER_STATUSES as readonly string[]).includes(statusRaw)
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
      packedAt: orders.packedAt,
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
    total: Math.round((Number(row.total) + Number.EPSILON) * 100) / 100,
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

/**
 * Stock-aware phone type options for the order item picker: only phone types
 * with available in-stock IMEIs (in-stock minus units scanned into other open
 * orders). `excludeOrderId` lets editing an order's own line see its full pool.
 * Registered before `/orders/:id` so "item-options" is not parsed as an id.
 */
ordersRouter.get("/orders/item-options", (req, res) => {
  const excludeOrderId = positiveIntParam(req.query.orderId);
  res.json({ items: stockOptionsForOrder(excludeOrderId) });
});

ordersRouter.get("/orders/:id", (req, res) => {
  const id = parseId(req.params.id, "order id");
  const detail = buildOrderDetail(id);
  if (!detail) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(detail);
});

ordersRouter.patch("/orders/:id", (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "order id");
  const input = parseBody(orderCustomerUpdateInputSchema, req.body);

  const order = db.select().from(orders).where(eq(orders.id, id)).get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }
  if (order.status !== "draft") {
    throw conflict(MESSAGES.orderEditDraft, "ORDER_NOT_DRAFT");
  }
  const assigned = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(eq(inventoryItems.orderId, id))
    .get();
  if (Number(assigned?.count ?? 0) > 0) {
    throw conflict(
      "This order already has scanned IMEIs. Release them before changing the customer.",
      "ORDER_HAS_UNITS",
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

  db.update(orders)
    .set({ customerId: customer.id })
    .where(eq(orders.id, id))
    .run();

  logAudit({
    userId: actor.id,
    action: "order.update",
    entityType: "order",
    entityId: id,
    details: {
      orderNumber: order.orderNumber,
      fromCustomerId: order.customerId,
      toCustomerId: customer.id,
      customerName: customer.name,
    },
  });

  res.json(buildOrderDetail(id));
});

ordersRouter.delete("/orders/:id", (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "order id");

  const order = db.select().from(orders).where(eq(orders.id, id)).get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }

  let releasedUnits = 0;
  db.transaction((tx) => {
    const assigned = tx
      .select({ count: sql<number>`count(*)` })
      .from(inventoryItems)
      .where(eq(inventoryItems.orderId, id))
      .get();
    releasedUnits = Number(assigned?.count ?? 0);

    tx.update(inventoryItems)
      .set({ status: "in_stock", soldAt: null, orderId: null })
      .where(eq(inventoryItems.orderId, id))
      .run();
    tx.delete(orderItems).where(eq(orderItems.orderId, id)).run();
    tx.delete(orders).where(eq(orders.id, id)).run();
  });

  logAudit({
    userId: actor.id,
    action: "order.delete",
    entityType: "order",
    entityId: id,
    details: {
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      releasedUnits,
    },
  });

  res.json({ ok: true, releasedUnits });
});

ordersRouter.post("/orders/:id/items", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const input = parseBody(orderItemInputSchema, req.body);

  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }
  if (order.status !== "draft") {
    throw conflict(MESSAGES.orderPlanLocked, "ORDER_NOT_DRAFT");
  }

  const model = db
    .select({ id: phoneModels.id, modelName: phoneModels.modelName })
    .from(phoneModels)
    .where(eq(phoneModels.id, input.phoneModelId))
    .get();
  if (!model) {
    throw badRequest(MESSAGES.modelNotFound, "phoneModelId");
  }

  const duplicate = db
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        eq(orderItems.phoneModelId, model.id),
      ),
    )
    .get();
  if (duplicate) {
    throw conflict(MESSAGES.orderItemDuplicate, "ORDER_ITEM_DUPLICATE", "phoneModelId");
  }

  const available = availableInStockForType(model.id, orderId);
  if (available <= 0) {
    throw conflict(
      `No in-stock units of "${model.modelName}" are available.`,
      "ORDER_ITEM_NO_STOCK",
      "phoneModelId",
    );
  }
  if (input.quantity > available) {
    throw conflict(
      `Only ${available} unit${available === 1 ? "" : "s"} of "${model.modelName}" are available in stock.`,
      "ORDER_ITEM_INSUFFICIENT_STOCK",
      "quantity",
    );
  }

  const created = db
    .insert(orderItems)
    .values({
      orderId,
      phoneModelId: model.id,
      quantity: input.quantity,
      unitPrice: input.unitPrice,
    })
    .returning()
    .get();

  logAudit({
    userId: actor.id,
    action: "order.item_add",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber: order.orderNumber,
      orderItemId: created.id,
      phoneModelId: model.id,
      modelName: model.modelName,
      quantity: input.quantity,
      unitPrice: input.unitPrice,
    },
  });

  res.status(201).json(buildOrderDetail(orderId));
});

ordersRouter.patch("/orders/:id/items/:itemId", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const itemId = parseId(req.params.itemId, "order item id");
  const input = parseBody(orderItemUpdateInputSchema, req.body);

  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }

  const line = db
    .select({
      id: orderItems.id,
      phoneModelId: orderItems.phoneModelId,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
      modelName: phoneModels.modelName,
    })
    .from(orderItems)
    .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
    .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
    .get();
  if (!line) throw notFound("Order item not found.", "ORDER_ITEM_NOT_FOUND");

  if (input.quantity !== undefined && order.status !== "draft") {
    throw conflict(MESSAGES.orderPlanLocked, "ORDER_NOT_DRAFT");
  }
  if (input.quantity !== undefined) {
    const assigned = db
      .select({ count: sql<number>`count(*)` })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.orderId, orderId),
          eq(inventoryItems.phoneModelId, line.phoneModelId),
        ),
      )
      .get();
    const assignedCount = Number(assigned?.count ?? 0);
    if (assignedCount > 0) {
      throw conflict(
        MESSAGES.orderItemUnitsLocked,
        "ORDER_ITEM_HAS_UNITS",
        "quantity",
      );
    }
  }

  const nextQuantity = input.quantity ?? line.quantity;
  const nextUnitPrice = input.unitPrice ?? line.unitPrice;

  if (input.quantity !== undefined) {
    const available = availableInStockForType(line.phoneModelId, orderId);
    if (nextQuantity > available) {
      throw conflict(
        available <= 0
          ? `No in-stock units of "${line.modelName}" are available.`
          : `Only ${available} unit${available === 1 ? "" : "s"} of "${line.modelName}" are available in stock.`,
        "ORDER_ITEM_INSUFFICIENT_STOCK",
        "quantity",
      );
    }
  }

  db.update(orderItems)
    .set({ quantity: nextQuantity, unitPrice: nextUnitPrice })
    .where(eq(orderItems.id, itemId))
    .run();

  logAudit({
    userId: actor.id,
    action: "order.item_update",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber: order.orderNumber,
      orderItemId: itemId,
      phoneModelId: line.phoneModelId,
      modelName: line.modelName,
      fromQuantity: line.quantity,
      toQuantity: nextQuantity,
      fromUnitPrice: line.unitPrice,
      toUnitPrice: nextUnitPrice,
    },
  });

  res.json(buildOrderDetail(orderId));
});

ordersRouter.delete("/orders/:id/items/:itemId", (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const itemId = parseId(req.params.itemId, "order item id");

  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }
  if (order.status !== "draft") {
    throw conflict(MESSAGES.orderPlanLocked, "ORDER_NOT_DRAFT");
  }

  const line = db
    .select({
      id: orderItems.id,
      phoneModelId: orderItems.phoneModelId,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
      modelName: phoneModels.modelName,
    })
    .from(orderItems)
    .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
    .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)))
    .get();
  if (!line) throw notFound("Order item not found.", "ORDER_ITEM_NOT_FOUND");

  const assigned = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.orderId, orderId),
        eq(inventoryItems.phoneModelId, line.phoneModelId),
      ),
    )
    .get();
  if (Number(assigned?.count ?? 0) > 0) {
    throw conflict(MESSAGES.orderItemHasUnits, "ORDER_ITEM_HAS_UNITS");
  }

  db.delete(orderItems).where(eq(orderItems.id, itemId)).run();

  logAudit({
    userId: actor.id,
    action: "order.item_remove",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber: order.orderNumber,
      orderItemId: itemId,
      phoneModelId: line.phoneModelId,
      modelName: line.modelName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    },
  });

  res.json(buildOrderDetail(orderId));
});
