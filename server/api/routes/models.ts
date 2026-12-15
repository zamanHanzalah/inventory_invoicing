import { Router } from "express";
import { asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  orderItems,
  phoneModels,
  shipments,
  suppliers,
} from "../../db/schema";
import {
  MESSAGES,
  MAX_IMEI_BATCH,
  normalizeImei,
  phoneModelInputSchema,
} from "../../../src/lib/validation";
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseBody,
  parseId,
} from "../errors";
import { logAudit, logPermissionDenied } from "../audit";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
import {
  combine,
  offsetOf,
  paged,
  parseListQuery,
  positiveIntParam,
  resolveSort,
  textMatch,
} from "../query";

export const modelsRouter = Router();

// Any signed-in user can read the sanitized catalogue; writes are manager-only.
modelsRouter.use("/models", requireAuth);

type IntakeResult = {
  input: string;
  imei: string;
  ok: boolean;
  message?: string;
};

const modelListSelect = {
  id: phoneModels.id,
  modelName: phoneModels.modelName,
  unitPrice: phoneModels.unitPrice,
  shipmentId: phoneModels.shipmentId,
  supplierId: shipments.supplierId,
  supplierName: suppliers.name,
  shipmentDate: shipments.shipmentDate,
  createdAt: phoneModels.createdAt,
  total: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id})`,
  inStock: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'in_stock')`,
  sold: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'sold')`,
};

/** Catalogue list: search, filter, sort and paginate. */
modelsRouter.get("/models", (req, res) => {
  const actor = currentUser(req);
  const isManager = actor.role === "admin" || actor.role === "manager";
  const list = parseListQuery(req);
  const shipmentId = positiveIntParam(req.query.shipmentId);
  const supplierId = positiveIntParam(req.query.supplierId);

  const filters = combine([
    textMatch(list.q, [phoneModels.modelName]),
    shipmentId ? eq(phoneModels.shipmentId, shipmentId) : undefined,
    supplierId ? eq(shipments.supplierId, supplierId) : undefined,
  ]);

  const sortColumns: Record<string, SQL | AnyColumn> = {
    modelName: phoneModels.modelName,
    unitPrice: phoneModels.unitPrice,
    createdAt: phoneModels.createdAt,
    shipmentDate: shipments.shipmentDate,
    inStock: sql`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'in_stock')`,
    sold: sql`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'sold')`,
  };
  const sort = resolveSort(sortColumns, req, "modelName", "asc");

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .where(filters)
    .get();

  const rows = db
    .select(modelListSelect)
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      asc(phoneModels.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  const items = rows.map((row) => ({
    ...row,
    // Employees get the catalogue needed for inventory filters without
    // supplier/shipment sourcing details.
    supplierName: isManager ? row.supplierName : null,
    supplierId: isManager ? row.supplierId : null,
    total: Number(row.total),
    inStock: Number(row.inStock),
    sold: Number(row.sold),
  }));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

modelsRouter.post("/shipments/:id/models", requireAuth, requireManager, (req, res) => {
  const actor = currentUser(req);
  const shipmentId = parseId(req.params.id, "shipment id");
  const input = parseBody(phoneModelInputSchema, req.body);

  const shipment = db
    .select({ id: shipments.id, status: shipments.status })
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .get();
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");
  if (shipment.status === "completed") {
    throw conflict(MESSAGES.shipmentCompleted, "SHIPMENT_COMPLETED");
  }

  const created = db
    .insert(phoneModels)
    .values({
      shipmentId,
      modelName: input.modelName,
      unitPrice: input.unitPrice,
      createdAt: new Date().toISOString(),
    })
    .returning()
    .get();

  logAudit({
    userId: actor.id,
    action: "model.create",
    entityType: "phone_model",
    entityId: created.id,
    details: {
      shipmentId,
      modelId: created.id,
      modelName: created.modelName,
      unitPrice: created.unitPrice,
    },
  });

  res.status(201).json({ ...created, total: 0, inStock: 0, sold: 0, imeis: [] });
});

modelsRouter.delete("/models/:id", requireAuth, requireManager, (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "model id");

  const model = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      shipmentId: phoneModels.shipmentId,
      shipmentStatus: shipments.status,
    })
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");
  if (model.shipmentStatus === "completed") {
    throw conflict(MESSAGES.shipmentCompleted, "SHIPMENT_COMPLETED");
  }

  const stock = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(eq(inventoryItems.phoneModelId, id))
    .get();

  if (stock && Number(stock.count) > 0) {
    throw conflict(
      "This model already has IMEIs recorded and cannot be deleted.",
      "MODEL_HAS_INVENTORY",
    );
  }

  const onOrder = db
    .select({ count: sql<number>`count(*)` })
    .from(orderItems)
    .where(eq(orderItems.phoneModelId, id))
    .get();

  if (onOrder && Number(onOrder.count) > 0) {
    throw conflict(
      "This model is used by an order and cannot be deleted.",
      "MODEL_IN_ORDER",
    );
  }

  db.delete(phoneModels).where(eq(phoneModels.id, id)).run();
  logAudit({
    userId: actor.id,
    action: "model.delete",
    entityType: "phone_model",
    entityId: id,
    details: {
      shipmentId: model.shipmentId,
      modelId: id,
      modelName: model.modelName,
    },
  });
  res.json({ ok: true });
});

modelsRouter.get("/models/:id/imeis", requireAuth, requireManager, (req, res) => {
  const id = parseId(req.params.id, "model id");

  const model = db
    .select()
    .from(phoneModels)
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

  const items = db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      receivedAt: inventoryItems.receivedAt,
      soldAt: inventoryItems.soldAt,
      orderId: inventoryItems.orderId,
    })
    .from(inventoryItems)
    .where(eq(inventoryItems.phoneModelId, id))
    .orderBy(asc(inventoryItems.imei))
    .all();

  res.json(items);
});

/** IMEI intake: accepts { imei } or { imeis: [...] }. Any role may add stock to an active shipment. */
modelsRouter.post("/models/:id/imeis", requireAuth, (req, res) => {
  const actor = currentUser(req);
  const isManager = actor.role === "admin" || actor.role === "manager";
  const id = parseId(req.params.id, "model id");
  const body = (req.body ?? {}) as { imei?: unknown; imeis?: unknown };

  let rawList: string[];
  if (Array.isArray(body.imeis)) {
    rawList = body.imeis.map((value) => String(value ?? ""));
  } else if (typeof body.imei === "string") {
    rawList = [body.imei];
  } else {
    throw badRequest(MESSAGES.imeiFormat, "imei");
  }

  if (rawList.length === 0) {
    throw badRequest("Enter at least one IMEI.", "imei");
  }
  if (rawList.length > MAX_IMEI_BATCH) {
    throw badRequest(
      `Add at most ${MAX_IMEI_BATCH} IMEIs at a time.`,
      "imeis",
    );
  }

  const model = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      shipmentId: phoneModels.shipmentId,
      shipmentStatus: shipments.status,
    })
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

  if (model.shipmentStatus === "completed") {
    if (!isManager) {
      logPermissionDenied(req, {
        entityType: "shipment",
        entityId: model.shipmentId,
        details: {
          reason: "shipment_completed",
          shipmentStatus: model.shipmentStatus,
          phoneModelId: id,
        },
      });
      throw forbidden(MESSAGES.shipmentCompletedForbidden);
    }
    throw conflict(MESSAGES.shipmentCompleted, "SHIPMENT_COMPLETED");
  }

  const nowIso = new Date().toISOString();
  const single = rawList.length === 1;

  const results = db.transaction((tx): IntakeResult[] => {
    const out: IntakeResult[] = [];
    const seenInBatch = new Set<string>();

    for (const raw of rawList) {
      const imei = normalizeImei(raw);

      if (!/^\d{15}$/.test(imei)) {
        out.push({ input: raw, imei, ok: false, message: MESSAGES.imeiFormat });
        continue;
      }

      if (seenInBatch.has(imei)) {
        out.push({
          input: raw,
          imei,
          ok: false,
          message: "Duplicate IMEI earlier in this batch.",
        });
        continue;
      }

      const existing = tx
        .select({ id: inventoryItems.id })
        .from(inventoryItems)
        .where(eq(inventoryItems.imei, imei))
        .get();

      if (existing) {
        out.push({
          input: raw,
          imei,
          ok: false,
          message: MESSAGES.imeiDuplicate,
        });
        continue;
      }

      tx.insert(inventoryItems)
        .values({
          phoneModelId: id,
          imei,
          status: "in_stock",
          receivedAt: nowIso,
        })
        .run();

      seenInBatch.add(imei);
      out.push({ input: raw, imei, ok: true });
    }

    return out;
  });

  const addedImeis = results.filter((entry) => entry.ok).map((entry) => entry.imei);
  const added = addedImeis.length;

  if (added > 0) {
    // One grouped audit row per intake action, with the complete IMEI list.
    logAudit({
      userId: actor.id,
      action: "inventory.intake",
      entityType: "inventory_item",
      entityId: null,
      details: {
        shipmentId: model.shipmentId,
        phoneModelId: id,
        phoneModelName: model.modelName,
        count: added,
        rejected: results.length - added,
        imeis: addedImeis,
      },
    });
  }

  if (single && results[0] && !results[0].ok) {
    const message = results[0].message ?? MESSAGES.imeiFormat;
    logAudit({
      userId: actor.id,
      action: "inventory.intake_rejected",
      entityType: "inventory_item",
      entityId: null,
      details: {
        shipmentId: model.shipmentId,
        phoneModelId: id,
        phoneModelName: model.modelName,
        input: rawList[0],
        message,
      },
    });
    if (message === MESSAGES.imeiDuplicate) {
      throw conflict(message, "IMEI_DUPLICATE", "imei");
    }
    throw new AppError(400, "IMEI_INVALID", message, { field: "imei" });
  }

  res.status(added > 0 ? 201 : 200).json({
    added,
    rejected: results.length - added,
    results,
  });
});
