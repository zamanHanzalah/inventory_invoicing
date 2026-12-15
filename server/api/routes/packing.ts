import { Router } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  customers,
  inventoryItems,
  orderItems,
  orders,
  phoneModels,
} from "../../db/schema";
import {
  MESSAGES,
  normalizeImei,
  scanBatchInputSchema,
  scanImeiInputSchema,
} from "../../../src/lib/validation";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseBody,
  parseId,
} from "../errors";
import { buildOrderDetail } from "../orderData";
import { logAudit, logPermissionDenied } from "../audit";
import { currentUser, requireAuth } from "../middleware/auth";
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

export const packingRouter = Router();

packingRouter.use("/packing", requireAuth);

function isManagerRole(role: string): boolean {
  return role === "admin" || role === "manager";
}

function buildPackingDetail(orderId: number, isManager: boolean) {
  const detail = buildOrderDetail(orderId);
  if (!detail) return null;

  const base = {
    id: detail.id,
    orderNumber: detail.orderNumber,
    customerName: detail.customerName,
    createdAt: detail.createdAt,
    status: detail.status,
    plannedUnits: detail.totalUnits,
    assignedUnits: detail.assignedUnits,
    isFullyPacked: detail.isFullyPacked,
    lines: detail.lines.map((line) => ({
      id: line.id,
      phoneModelId: line.phoneModelId,
      modelName: line.modelName,
      quantity: line.quantity,
      assignedQuantity: line.assignedQuantity,
      remainingQuantity: line.remainingQuantity,
      unitPrice: isManager ? line.unitPrice : null,
      lineTotal: isManager ? line.lineTotal : null,
    })),
    units: detail.units.map((unit) => ({
      id: unit.id,
      imei: unit.imei,
      status: unit.status,
      soldAt: unit.soldAt,
      phoneModelId: unit.phoneModelId,
      modelName: unit.modelName,
      unitPrice: isManager ? unit.unitPrice : null,
    })),
  };

  if (!isManager) {
    return {
      ...base,
      grandTotal: null as number | null,
      invoiceNumber: null as string | null,
    };
  }

  return {
    ...base,
    customerContactPerson: detail.customerContactPerson,
    customerPhone: detail.customerPhone,
    customerEmail: detail.customerEmail,
    grandTotal: detail.grandTotal,
    invoiceNumber: detail.invoiceNumber,
  };
}

function denyNonDraftForEmployee(
  req: Parameters<typeof logPermissionDenied>[0],
  order: { id: number; status: string },
  isManager: boolean,
): void {
  if (order.status === "draft") return;
  if (!isManager) {
    logPermissionDenied(req, {
      entityType: "order",
      entityId: order.id,
      details: { reason: "order_not_draft", orderStatus: order.status },
    });
    throw forbidden(MESSAGES.orderNotDraft);
  }
}

packingRouter.get("/packing/orders", (req, res) => {
  void currentUser(req);
  const list = parseListQuery(req);
  const customerId = positiveIntParam(req.query.customerId);

  const filters = combine([
    textMatch(list.q, [orders.orderNumber, customers.name]),
    customerId ? eq(orders.customerId, customerId) : undefined,
    dateRangeFilter(orders.createdAt, list),
    // The packing queue only contains orders still waiting to be scanned.
    eq(orders.status, "draft"),
  ]);

  const sort = resolveSort(
    {
      createdAt: orders.createdAt,
      orderNumber: orders.orderNumber,
      customer: customers.name,
    },
    req,
    "createdAt",
    "asc",
  );

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(filters)
    .get();

  const rows = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      createdAt: orders.createdAt,
      status: orders.status,
      plannedUnits: sql<number>`coalesce((select sum(quantity) from order_items where order_items.order_id = ${orders.id}), 0)`,
      assignedUnits: sql<number>`(select count(*) from inventory_items where inventory_items.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      asc(orders.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  const items = rows.map((row) => {
    const plannedUnits = Number(row.plannedUnits);
    const assignedUnits = Number(row.assignedUnits);
    return {
      id: row.id,
      orderNumber: row.orderNumber,
      customerName: row.customerName,
      createdAt: row.createdAt,
      status: row.status,
      plannedUnits,
      assignedUnits,
      isFullyPacked:
        plannedUnits > 0 && assignedUnits === plannedUnits,
    };
  });

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

packingRouter.get("/packing/orders/:id", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const id = parseId(req.params.id, "order id");

  const order = db
    .select({ id: orders.id, status: orders.status })
    .from(orders)
    .where(eq(orders.id, id))
    .get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  denyNonDraftForEmployee(req, order, isManager);

  const detail = buildPackingDetail(id, isManager);
  if (!detail) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(detail);
});

function assertWritableDraft(
  req: Parameters<typeof logPermissionDenied>[0],
  order: { id: number; status: string; orderNumber: string },
  isManager: boolean,
): void {
  if (order.status === "draft") return;
  if (!isManager) {
    logPermissionDenied(req, {
      entityType: "order",
      entityId: order.id,
      details: { reason: "order_not_draft", orderStatus: order.status },
    });
    throw forbidden(MESSAGES.orderNotDraft);
  }
  if (order.status === "invoiced") {
    throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
  }
  throw conflict(MESSAGES.orderNotDraft, "ORDER_NOT_DRAFT");
}

packingRouter.post("/packing/orders/:id/scan", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const orderId = parseId(req.params.id, "order id");
  const body = parseBody(scanImeiInputSchema, req.body);
  const imei = normalizeImei(body.imei);

  const existingOrder = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  if (!existingOrder) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  assertWritableDraft(req, existingOrder, isManager);

  let scannedItemId = 0;
  let orderNumber = existingOrder.orderNumber;
  let phoneModelId = 0;
  let modelName = "";

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status !== "draft") {
      throw conflict(MESSAGES.orderNotDraft, "ORDER_NOT_DRAFT");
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

    if (!item) throw notFound(MESSAGES.imeiNotFound, "IMEI_NOT_FOUND");
    if (item.orderId === orderId) {
      throw conflict(MESSAGES.imeiAlreadyInOrder, "IMEI_IN_ORDER", "imei");
    }
    if (item.status === "sold" || item.orderId !== null) {
      throw conflict(MESSAGES.imeiSold, "IMEI_SOLD", "imei");
    }

    const line = tx
      .select({
        id: orderItems.id,
        quantity: orderItems.quantity,
        modelName: phoneModels.modelName,
      })
      .from(orderItems)
      .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.phoneModelId, item.phoneModelId),
        ),
      )
      .get();

    if (!line) {
      throw conflict(MESSAGES.modelNotRequested, "MODEL_NOT_REQUESTED", "imei");
    }

    const assigned = tx
      .select({ count: sql<number>`count(*)` })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.orderId, orderId),
          eq(inventoryItems.phoneModelId, item.phoneModelId),
        ),
      )
      .get();
    if (Number(assigned?.count ?? 0) >= line.quantity) {
      throw conflict(
        MESSAGES.orderQuantityReached,
        "ORDER_QUANTITY_REACHED",
        "imei",
      );
    }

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

    scannedItemId = item.id;
    phoneModelId = item.phoneModelId;
    modelName = line.modelName;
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
      phoneModelId,
      modelName,
    },
  });

  res.json(buildPackingDetail(orderId, isManager));
});

packingRouter.post("/packing/orders/:id/scan-batch", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const orderId = parseId(req.params.id, "order id");
  const body = parseBody(scanBatchInputSchema, req.body);

  const existingOrder = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  if (!existingOrder) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  assertWritableDraft(req, existingOrder, isManager);

  type BatchOutcome = {
    input: string;
    imei: string;
    ok: boolean;
    message?: string;
    inventoryItemId?: number;
    phoneModelId?: number;
    modelName?: string;
  };
  const outcomes: BatchOutcome[] = [];
  let orderNumber = existingOrder.orderNumber;

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status !== "draft") {
      throw conflict(MESSAGES.orderNotDraft, "ORDER_NOT_DRAFT");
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

      const line = tx
        .select({
          id: orderItems.id,
          quantity: orderItems.quantity,
          modelName: phoneModels.modelName,
        })
        .from(orderItems)
        .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
        .where(
          and(
            eq(orderItems.orderId, orderId),
            eq(orderItems.phoneModelId, item.phoneModelId),
          ),
        )
        .get();

      if (!line) {
        outcomes.push({
          input: raw,
          imei,
          ok: false,
          message: MESSAGES.modelNotRequested,
        });
        continue;
      }

      const assigned = tx
        .select({ count: sql<number>`count(*)` })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.orderId, orderId),
            eq(inventoryItems.phoneModelId, item.phoneModelId),
          ),
        )
        .get();
      if (Number(assigned?.count ?? 0) >= line.quantity) {
        outcomes.push({
          input: raw,
          imei,
          ok: false,
          message: MESSAGES.orderQuantityReached,
        });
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

      seenInBatch.add(item.id);
      outcomes.push({
        input: raw,
        imei,
        ok: true,
        inventoryItemId: item.id,
        phoneModelId: item.phoneModelId,
        modelName: line.modelName,
      });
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
        phoneModelId: entry.phoneModelId,
        modelName: entry.modelName,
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

packingRouter.delete("/packing/orders/:id/items/:inventoryItemId", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const orderId = parseId(req.params.id, "order id");
  const inventoryItemId = parseId(req.params.inventoryItemId, "inventory item id");

  const existingOrder = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  if (!existingOrder) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  assertWritableDraft(req, existingOrder, isManager);

  let removedImei = "";
  let orderNumber = existingOrder.orderNumber;
  let phoneModelId = 0;

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status !== "draft") {
      throw conflict(MESSAGES.orderNotDraft, "ORDER_NOT_DRAFT");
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
    phoneModelId = item.phoneModelId;

    tx.update(inventoryItems)
      .set({ status: "in_stock", soldAt: null, orderId: null })
      .where(eq(inventoryItems.id, item.id))
      .run();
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
      phoneModelId,
    },
  });

  res.json(buildPackingDetail(orderId, isManager));
});

packingRouter.post("/packing/orders/:id/pack", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const orderId = parseId(req.params.id, "order id");

  const existingOrder = db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  if (!existingOrder) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  assertWritableDraft(req, existingOrder, isManager);

  let orderNumber = existingOrder.orderNumber;

  db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
    if (order.status === "invoiced") {
      throw conflict(MESSAGES.orderLocked, "ORDER_LOCKED");
    }
    if (order.status === "packed") {
      throw conflict("This order is already marked as packed.", "ORDER_ALREADY_PACKED");
    }
    if (order.status !== "draft") {
      throw conflict(MESSAGES.orderNotDraft, "ORDER_NOT_DRAFT");
    }
    orderNumber = order.orderNumber;

    const lines = tx
      .select({
        phoneModelId: orderItems.phoneModelId,
        quantity: orderItems.quantity,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .all();

    if (lines.length === 0) {
      throw badRequest(MESSAGES.orderNotReady, "items");
    }

    for (const line of lines) {
      const assigned = tx
        .select({ count: sql<number>`count(*)` })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.orderId, orderId),
            eq(inventoryItems.phoneModelId, line.phoneModelId),
          ),
        )
        .get();
      if (Number(assigned?.count ?? 0) !== line.quantity) {
          throw badRequest(MESSAGES.orderNotReady, "items");
        }
      }
  
      const totalAssigned = tx
        .select({ count: sql<number>`count(*)` })
        .from(inventoryItems)
        .where(eq(inventoryItems.orderId, orderId))
        .get();
      const plannedTotal = lines.reduce((sum, line) => sum + line.quantity, 0);
      if (lines.length === 0 || Number(totalAssigned?.count ?? 0) !== plannedTotal) {
        throw badRequest(MESSAGES.orderNotReady, "items");
      }
  
      tx.update(orders)
      .set({ status: "packed", packedAt: new Date().toISOString() })
      .where(eq(orders.id, orderId))
      .run();
  });

  logAudit({
    userId: actor.id,
    action: "order.pack",
    entityType: "order",
    entityId: orderId,
    details: { orderNumber },
  });

  res.json(buildPackingDetail(orderId, isManager));
});
