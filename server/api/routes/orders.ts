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
  orderItemPriceInputSchema,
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

ordersRouter.use("/orders", requireAuth, requireManager);

ordersRouter.get("/orders", async (req, res) => {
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

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(filters);
  const totalRow = totalRows[0];

  const rows = await db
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
      phoneCount: sql<number>`(select count(distinct phone_model_id) from inventory_items where inventory_items.order_id = ${orders.id})`,
      imeiCount: sql<number>`(select count(*) from inventory_items where inventory_items.order_id = ${orders.id})`,
      pricedCount: sql<number>`(select count(*) from order_items oi where oi.order_id = ${orders.id} and exists (select 1 from inventory_items ii where ii.order_id = ${orders.id} and ii.phone_model_id = oi.phone_model_id))`,
      total: sql<number>`coalesce((
        select sum(
          (select count(*) from inventory_items ii
             where ii.order_id = ${orders.id} and ii.phone_model_id = oi.phone_model_id) * oi.unit_price
        )
        from order_items oi where oi.order_id = ${orders.id}
      ), 0)`,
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
    .offset(offsetOf(list));

  const items = rows.map((row) => ({
    ...row,
    invoiceNumber: row.invoiceNumber ?? null,
    phoneCount: Number(row.phoneCount),
    imeiCount: Number(row.imeiCount),
    pricedCount: Number(row.pricedCount),
    total: Math.round((Number(row.total) + Number.EPSILON) * 100) / 100,
  }));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

ordersRouter.get("/orders/next-number", async (_req, res) => {
  const prefix = `ORD-${todayIsoDate().replace(/-/g, "")}-`;
  const rows = await db
    .select({ orderNumber: orders.orderNumber })
    .from(orders)
    .where(like(orders.orderNumber, `${prefix}%`));

  let highest = 0;
  for (const row of rows) {
    const suffix = Number(row.orderNumber.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > highest) highest = suffix;
  }

  res.json({ orderNumber: `${prefix}${String(highest + 1).padStart(3, "0")}` });
});

/**
 * Create an order (customer only).
 */
ordersRouter.post("/orders", async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(createOrderInputSchema, req.body);

  const existing = (
    await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderNumber, input.orderNumber))
  )[0];

  if (existing) {
    throw conflict(
      MESSAGES.orderNumberTaken,
      "ORDER_NUMBER_TAKEN",
      "orderNumber",
    );
  }

  const customer = (
    await db
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(eq(customers.id, input.customerId))
  )[0];
  if (!customer) {
    throw badRequest("Select an existing customer.", "customerId");
  }

  const [{ id: createdId }] = await db
    .insert(orders)
    .values({
      orderNumber: input.orderNumber,
      customerId: customer.id,
      createdAt: new Date().toISOString(),
      status: "draft",
    })
    .$returningId();
  const created = (await db.select().from(orders).where(eq(orders.id, createdId)))[0];

  void logAudit({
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

  res.status(201).json(await buildOrderDetail(created.id, { access: "manager" }));
});

ordersRouter.get("/orders/:id", async (req, res) => {
  const id = parseId(req.params.id, "order id");
  const detail = await buildOrderDetail(id, { access: "manager" });
  if (!detail) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(detail);
});

ordersRouter.patch("/orders/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "order id");
  const input = parseBody(orderCustomerUpdateInputSchema, req.body);

  const order = (await db.select().from(orders).where(eq(orders.id, id)))[0];
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }
  if (order.status !== "draft") {
    throw conflict(MESSAGES.orderEditDraft, "ORDER_NOT_DRAFT");
  }
  const assignedRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(eq(inventoryItems.orderId, id));
  if (Number(assignedRows[0]?.count ?? 0) > 0) {
    throw conflict(
      "This order already has scanned IMEIs. Release them before changing the customer.",
      "ORDER_HAS_UNITS",
    );
  }

  const customer = (
    await db
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(eq(customers.id, input.customerId))
  )[0];
  if (!customer) {
    throw badRequest("Select an existing customer.", "customerId");
  }

  await db.update(orders).set({ customerId: customer.id }).where(eq(orders.id, id));

  void logAudit({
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

  res.json(await buildOrderDetail(id, { access: "manager" }));
});

ordersRouter.delete("/orders/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "order id");

  const order = (await db.select().from(orders).where(eq(orders.id, id)))[0];
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }

  let releasedUnits = 0;
  await db.transaction(async (tx) => {
    const assignedRows = await tx
      .select({ count: sql<number>`count(*)` })
      .from(inventoryItems)
      .where(eq(inventoryItems.orderId, id));
    releasedUnits = Number(assignedRows[0]?.count ?? 0);

    await tx
      .update(inventoryItems)
      .set({ status: "in_stock", soldAt: null, orderId: null })
      .where(eq(inventoryItems.orderId, id));
    await tx.delete(orderItems).where(eq(orderItems.orderId, id));
    await tx.delete(orders).where(eq(orders.id, id));
  });

  void logAudit({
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

ordersRouter.post("/orders/:id/items", async (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const input = parseBody(orderItemPriceInputSchema, req.body);

  const order = (await db.select().from(orders).where(eq(orders.id, orderId)))[0];
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }

  const model = (
    await db
      .select({ id: phoneModels.id, modelName: phoneModels.modelName })
      .from(phoneModels)
      .where(eq(phoneModels.id, input.phoneModelId))
  )[0];
  if (!model) {
    throw badRequest(MESSAGES.modelNotFound, "phoneModelId");
  }

  const scannedRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.orderId, orderId),
        eq(inventoryItems.phoneModelId, model.id),
      ),
    );
  const scannedCount = Number(scannedRows[0]?.count ?? 0);
  if (scannedCount <= 0) {
    throw conflict(MESSAGES.orderItemNoUnits, "ORDER_ITEM_NO_UNITS", "phoneModelId");
  }

  const existing = (
    await db
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.phoneModelId, model.id),
        ),
      )
  )[0];

  let itemId: number;
  if (existing) {
    await db
      .update(orderItems)
      .set({ quantity: scannedCount, unitPrice: input.unitPrice })
      .where(eq(orderItems.id, existing.id));
    itemId = existing.id;
  } else {
    const [{ id: createdItemId }] = await db
      .insert(orderItems)
      .values({
        orderId,
        phoneModelId: model.id,
        quantity: scannedCount,
        unitPrice: input.unitPrice,
      })
      .$returningId();
    itemId = createdItemId;
  }

  void logAudit({
    userId: actor.id,
    action: existing ? "order.item_update" : "order.item_add",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber: order.orderNumber,
      orderItemId: itemId,
      phoneModelId: model.id,
      modelName: model.modelName,
      quantity: scannedCount,
      ...(existing ? { fromUnitPrice: existing.unitPrice } : {}),
      unitPrice: input.unitPrice,
    },
  });

  res.status(existing ? 200 : 201).json(await buildOrderDetail(orderId, { access: "manager" }));
});

ordersRouter.patch("/orders/:id/items/:itemId", async (req, res) => {
  const actor = currentUser(req);
  const orderId = parseId(req.params.id, "order id");
  const itemId = parseId(req.params.itemId, "order item id");
  const input = parseBody(orderItemUpdateInputSchema, req.body);

  const order = (await db.select().from(orders).where(eq(orders.id, orderId)))[0];
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }

  const line = (
    await db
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
  )[0];
  if (!line) throw notFound("Order item not found.", "ORDER_ITEM_NOT_FOUND");

  const scannedRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.orderId, orderId),
        eq(inventoryItems.phoneModelId, line.phoneModelId),
      ),
    );
  const scannedCount = Number(scannedRows[0]?.count ?? 0);

  await db
    .update(orderItems)
    .set({ unitPrice: input.unitPrice, quantity: Math.max(1, scannedCount) })
    .where(eq(orderItems.id, itemId));

  void logAudit({
    userId: actor.id,
    action: "order.item_update",
    entityType: "order",
    entityId: orderId,
    details: {
      orderNumber: order.orderNumber,
      orderItemId: itemId,
      phoneModelId: line.phoneModelId,
      modelName: line.modelName,
      quantity: scannedCount,
      fromUnitPrice: line.unitPrice,
      toUnitPrice: input.unitPrice,
    },
  });

  res.json(await buildOrderDetail(orderId, { access: "manager" }));
});
