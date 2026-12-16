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
import { maskImei, maskImeis, maskName } from "../mask";
import { logAudit, logPermissionDenied } from "../audit";
import { currentUser, requireAuth } from "../middleware/auth";
import {
  combine,
  dateRangeFilter,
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

/**
 * Packing payload: the scanned IMEIs grouped per phone type. Prices, totals,
 * customer contact details, full IMEI values and the customer name are only
 * included for managers — employees see counts plus masked IMEIs (last 6
 * digits) and a masked customer name, enough to scan and unscan their work
 * without exposing the full IMEI inventory or the customer base.
 */
function buildPackingDetail(orderId: number, isManager: boolean) {
  const detail = buildOrderDetail(orderId);
  if (!detail) return null;

  const base = {
    id: detail.id,
    orderNumber: detail.orderNumber,
    customerName: isManager ? detail.customerName : maskName(detail.customerName),
    createdAt: detail.createdAt,
    status: detail.status,
    scannedUnits: detail.scannedUnits,
    phoneCount: detail.phoneCount,
    isReadyToPack: detail.isReadyToPack,
    scannedGroups: detail.scannedGroups.map((group) => ({
      phoneModelId: group.phoneModelId,
      modelName: group.modelName,
      scannedCount: group.scannedCount,
      lineId: group.lineId,
      unitPrice: isManager ? group.unitPrice : null,
      lineTotal: isManager ? group.lineTotal : null,
      imeis: isManager ? group.imeis : maskImeis(group.imeis),
    })),
    units: detail.units.map((unit) => ({
      id: unit.id,
      imei: isManager ? unit.imei : maskImei(unit.imei),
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

/**
 * Keep a priced line in sync with the number of scanned IMEIs of its phone
 * type: scanning creates / grows the line when it is priced, unscanning
 * shrinks it and removes the line once no IMEIs remain.
 */
function syncPricedLineQuantity(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  orderId: number,
  phoneModelId: number,
): void {
  const scanned = tx
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.orderId, orderId),
        eq(inventoryItems.phoneModelId, phoneModelId),
      ),
    )
    .get();
  const count = Number(scanned?.count ?? 0);
  const line = tx
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(
      and(
        eq(orderItems.orderId, orderId),
        eq(orderItems.phoneModelId, phoneModelId),
      ),
    )
    .get();

  if (count <= 0) {
    if (line) {
      tx.delete(orderItems).where(eq(orderItems.id, line.id)).run();
    }
    return;
  }
  if (line) {
    tx.update(orderItems).set({ quantity: count }).where(eq(orderItems.id, line.id)).run();
  }
}

packingRouter.get("/packing/orders", (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const list = parseListQuery(req);
  const customerId = positiveIntParam(req.query.customerId);

  const filters = combine([
    // Customer search and customer filter are manager-only so employees cannot
    // probe the customer base through the queue's search side channel.
    textMatch(
      list.q,
      isManager ? [orders.orderNumber, customers.name] : [orders.orderNumber],
    ),
    isManager && customerId ? eq(orders.customerId, customerId) : undefined,
    dateRangeFilter(orders.createdAt, list),
    // The packing queue only contains orders still waiting to be scanned.
    eq(orders.status, "draft"),
  ]);

  const sort = resolveSort(
    {
      createdAt: orders.createdAt,
      orderNumber: orders.orderNumber,
      ...(isManager ? { customer: customers.name } : {}),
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
      scannedUnits: sql<number>`(select count(*) from inventory_items where inventory_items.order_id = ${orders.id})`,
      phoneCount: sql<number>`(select count(distinct phone_model_id) from inventory_items where inventory_items.order_id = ${orders.id})`,
      missingPrices: sql<number>`(
        select count(*) from (
          select distinct phone_model_id from inventory_items where inventory_items.order_id = ${orders.id}
        ) ii
        where not exists (
          select 1 from order_items oi where oi.order_id = ${orders.id} and oi.phone_model_id = ii.phone_model_id
        )
      )`,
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
    const scannedUnits = Number(row.scannedUnits);
    return {
      id: row.id,
      orderNumber: row.orderNumber,
      customerName: isManager ? row.customerName : maskName(row.customerName),
      createdAt: row.createdAt,
      status: row.status,
      scannedUnits,
      phoneCount: Number(row.phoneCount),
      pricedCount: Number(row.phoneCount) - Number(row.missingPrices),
      missingPrices: Number(row.missingPrices),
      isReadyToPack: scannedUnits > 0 && Number(row.missingPrices) === 0,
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

/** Scan one IMEI into a draft order. Any in-stock IMEI can be added. */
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

    const model = tx
      .select({ modelName: phoneModels.modelName })
      .from(phoneModels)
      .where(eq(phoneModels.id, item.phoneModelId))
      .get();
    if (!model) throw notFound(MESSAGES.modelNotFound, "phoneModelId");

    const nowIso = new Date().toISOString();
    tx.update(inventoryItems)
      .set({ status: "sold", soldAt: nowIso, orderId })
      .where(
        and(
          eq(inventoryItems.id, item.id),
          eq(inventoryItems.status, "in_stock"),
          sql`${inventoryItems.orderId} IS NULL`,
        ),
      )
      .run();

    syncPricedLineQuantity(tx, orderId, item.phoneModelId);

    scannedItemId = item.id;
    phoneModelId = item.phoneModelId;
    modelName = model.modelName;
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

/** Bulk scan: any in-stock IMEI can be added, in any quantity. */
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
    const touchedModels = new Set<number>();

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
        .select({ modelName: phoneModels.modelName })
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
            sql`${inventoryItems.orderId} IS NULL`,
          ),
        )
        .run();

      seenInBatch.add(item.id);
      touchedModels.add(item.phoneModelId);
      outcomes.push({
        input: raw,
        imei,
        ok: true,
        inventoryItemId: item.id,
        phoneModelId: item.phoneModelId,
        modelName: model.modelName,
      });
    }

    for (const phoneModelId of touchedModels) {
      syncPricedLineQuantity(tx, orderId, phoneModelId);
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

/** Unscan an IMEI from a draft order and return it to stock. */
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

    syncPricedLineQuantity(tx, orderId, phoneModelId);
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

/**
 * Mark a draft order as packed. Ready = at least one scanned IMEI and a
 * selling price set for every scanned phone type.
 */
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

    const scanned = tx
      .select({
        phoneModelId: inventoryItems.phoneModelId,
        count: sql<number>`count(*)`,
      })
      .from(inventoryItems)
      .where(eq(inventoryItems.orderId, orderId))
      .groupBy(inventoryItems.phoneModelId)
      .all();

    if (scanned.length === 0) {
      throw badRequest(MESSAGES.orderNothingScanned, "items");
    }

    for (const group of scanned) {
      const line = tx
        .select({
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.orderId, orderId),
            eq(orderItems.phoneModelId, group.phoneModelId),
          ),
        )
        .get();
      if (!line || !Number.isFinite(line.unitPrice) || line.unitPrice <= 0) {
        throw badRequest(MESSAGES.orderPricesMissing, "items");
      }
      const quantity = Number(group.count);
      if (line.quantity !== quantity) {
        tx.update(orderItems)
          .set({ quantity })
          .where(
            and(
              eq(orderItems.orderId, orderId),
              eq(orderItems.phoneModelId, group.phoneModelId),
            ),
          )
          .run();
      }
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
