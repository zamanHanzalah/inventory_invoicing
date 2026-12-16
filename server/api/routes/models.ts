import { Router } from "express";
import { and, asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  orderItems,
  phoneModels,
  shipmentPhoneModels,
  shipments,
} from "../../db/schema";
import {
  MESSAGES,
  MAX_IMEI_BATCH,
  modelCostUpdateSchema,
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

// Phone type management is manager-only; IMEI intake below allows all roles.
modelsRouter.use("/models", requireAuth);

type IntakeResult = {
  input: string;
  imei: string;
  ok: boolean;
  message?: string;
};

/** Finds a shared phone type by name (case-insensitive, trimmed). */
function findPhoneTypeByName(name: string) {
  return db
    .select()
    .from(phoneModels)
    .where(sql`lower(${phoneModels.modelName}) = lower(${name})`)
    .get();
}

/** Links a phone type to a shipment with its batch unit cost (idempotent upsert). */
function linkPhoneTypeToShipment(
  shipmentId: number,
  phoneModelId: number,
  cost: number,
) {
  const existing = db
    .select({ id: shipmentPhoneModels.id })
    .from(shipmentPhoneModels)
    .where(
      and(
        eq(shipmentPhoneModels.shipmentId, shipmentId),
        eq(shipmentPhoneModels.phoneModelId, phoneModelId),
      ),
    )
    .get();
  if (existing) {
    db.update(shipmentPhoneModels)
      .set({ cost })
      .where(eq(shipmentPhoneModels.id, existing.id))
      .run();
    return;
  }
  db.insert(shipmentPhoneModels)
    .values({
      shipmentId,
      phoneModelId,
      cost,
      createdAt: new Date().toISOString(),
    })
    .run();
}

/** Shared phone type catalogue with stock counts (manager-only). */
modelsRouter.get("/models", requireManager, (req, res) => {
  const list = parseListQuery(req);
  const shipmentId = positiveIntParam(req.query.shipmentId);

  const filters = combine([
    textMatch(list.q, [phoneModels.modelName]),
    shipmentId
      ? sql`exists (select 1 from shipment_phone_models spm where spm.phone_model_id = ${phoneModels.id} and spm.shipment_id = ${shipmentId})`
      : undefined,
  ]);

  const sortColumns: Record<string, SQL | AnyColumn> = {
    modelName: phoneModels.modelName,
    createdAt: phoneModels.createdAt,
    inStock: sql`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'in_stock')`,
    sold: sql`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'sold')`,
  };
  const sort = resolveSort(sortColumns, req, "modelName", "asc");

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(phoneModels)
    .where(filters)
    .get();

  const rows = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      createdAt: phoneModels.createdAt,
      total: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id})`,
      inStock: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'in_stock')`,
      sold: sql<number>`(select count(*) from inventory_items ii where ii.phone_model_id = ${phoneModels.id} and ii.status = 'sold')`,
    })
    .from(phoneModels)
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
    total: Number(row.total),
    inStock: Number(row.inStock),
    sold: Number(row.sold),
  }));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

/**
 * Create-or-reuse a shared phone type by name and link it to the shipment.
 * Phone types are created inline while receiving a shipment; no selling price.
 */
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

  let phoneType = findPhoneTypeByName(input.modelName);
  let createdType = false;
  if (!phoneType) {
    phoneType = db
      .insert(phoneModels)
      .values({
        modelName: input.modelName,
        createdAt: new Date().toISOString(),
      })
      .returning()
      .get();
    createdType = true;
  }

  linkPhoneTypeToShipment(shipmentId, phoneType.id, input.cost);

  if (createdType) {
    logAudit({
      userId: actor.id,
      action: "model.create",
      entityType: "phone_model",
      entityId: phoneType.id,
      details: {
        shipmentId,
        modelId: phoneType.id,
        modelName: phoneType.modelName,
        cost: input.cost,
      },
    });
  } else {
    logAudit({
      userId: actor.id,
      action: "model.link",
      entityType: "phone_model",
      entityId: phoneType.id,
      details: {
        shipmentId,
        modelId: phoneType.id,
        modelName: phoneType.modelName,
        cost: input.cost,
      },
    });
  }

  res.status(createdType ? 201 : 200).json({
    ...phoneType,
    cost: input.cost,
    total: 0,
    inStock: 0,
    sold: 0,
    imeis: [],
    reused: !createdType,
  });
});

/**
 * Update the batch unit cost of a phone type on a shipment. Sold units keep
 * their snapshotted cost; unsold in-stock units of this type adopt the new
 * cost so the whole not-yet-sold batch shares the corrected price.
 */
modelsRouter.patch(
  "/shipments/:id/models/:modelId/cost",
  requireAuth,
  requireManager,
  (req, res) => {
    const actor = currentUser(req);
    const shipmentId = parseId(req.params.id, "shipment id");
    const modelId = parseId(req.params.modelId, "model id");
    const input = parseBody(modelCostUpdateSchema, req.body);

    const link = db
      .select({ id: shipmentPhoneModels.id })
      .from(shipmentPhoneModels)
      .where(
        and(
          eq(shipmentPhoneModels.shipmentId, shipmentId),
          eq(shipmentPhoneModels.phoneModelId, modelId),
        ),
      )
      .get();
    if (!link) {
      throw notFound(
        "This phone type isn't linked to that shipment.",
        "MODEL_NOT_LINKED",
      );
    }

    const model = db
      .select({ id: phoneModels.id, modelName: phoneModels.modelName })
      .from(phoneModels)
      .where(eq(phoneModels.id, modelId))
      .get();
    if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

    let updatedUnits = 0;
    db.transaction((tx) => {
      tx.update(shipmentPhoneModels)
        .set({ cost: input.cost })
        .where(eq(shipmentPhoneModels.id, link.id))
        .run();

      // Only this shipment's unsold units adopt the corrected cost; sold units
      // keep their snapshot, and another shipment's units keep their own cost.
      const result = tx
        .update(inventoryItems)
        .set({ cost: input.cost })
        .where(
          and(
            eq(inventoryItems.phoneModelId, modelId),
            eq(inventoryItems.shipmentId, shipmentId),
            eq(inventoryItems.status, "in_stock"),
          ),
        )
        .run();
      updatedUnits = result.changes;
    });

    logAudit({
      userId: actor.id,
      action: "shipment_model.cost_update",
      entityType: "phone_model",
      entityId: modelId,
      details: {
        shipmentId,
        modelId,
        modelName: model.modelName,
        cost: input.cost,
        updatedUnits,
      },
    });

    res.json({
      id: model.id,
      modelName: model.modelName,
      cost: input.cost,
      updatedUnits,
    });
  },
);

/**
 * Remove a phone type from the shared catalogue. Only allowed when nothing
 * references it; shipment links (which belong to shipments) are removed too.
 */
modelsRouter.delete("/models/:id", requireAuth, requireManager, (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "model id");

  const model = db
    .select({ id: phoneModels.id, modelName: phoneModels.modelName })
    .from(phoneModels)
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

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

  const linkedShipments = db
    .select({ shipmentId: shipmentPhoneModels.shipmentId })
    .from(shipmentPhoneModels)
    .where(eq(shipmentPhoneModels.phoneModelId, id))
    .all();
  const shipmentIds = linkedShipments.map((row) => row.shipmentId);

  db.transaction((tx) => {
    tx.delete(shipmentPhoneModels)
      .where(eq(shipmentPhoneModels.phoneModelId, id))
      .run();
    tx.delete(phoneModels).where(eq(phoneModels.id, id)).run();
  });

  logAudit({
    userId: actor.id,
    action: "model.delete",
    entityType: "phone_model",
    entityId: id,
    details: {
      modelId: id,
      modelName: model.modelName,
      shipmentIds,
    },
  });
  res.json({ ok: true });
});

modelsRouter.get("/models/:id/imeis", requireManager, (req, res) => {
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

/**
 * IMEI intake: accepts { imei } or { imeis: [...] }. Any role may add stock to
 * an active shipment (a phone type linked to an active shipment).
 */
modelsRouter.post("/models/:id/imeis", requireAuth, (req, res) => {
  const actor = currentUser(req);
  const isManager = actor.role === "admin" || actor.role === "manager";
  const id = parseId(req.params.id, "model id");
  const body = (req.body ?? {}) as { imei?: unknown; imeis?: unknown; shipmentId?: unknown };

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
    throw badRequest(`Add at most ${MAX_IMEI_BATCH} IMEIs at a time.`, "imeis");
  }

  const model = db
    .select({ id: phoneModels.id, modelName: phoneModels.modelName })
    .from(phoneModels)
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

  // Determine which shipment this intake belongs to: an explicit shipmentId,
  // otherwise the most recent shipment linked to this shared phone type.
  const requestedShipmentId = positiveIntParam(body.shipmentId);
  const links = db
    .select({
      shipmentId: shipments.id,
      status: shipments.status,
      cost: shipmentPhoneModels.cost,
    })
    .from(shipmentPhoneModels)
    .innerJoin(shipments, eq(shipments.id, shipmentPhoneModels.shipmentId))
    .where(eq(shipmentPhoneModels.phoneModelId, id))
    .all();

  if (links.length === 0) {
    throw conflict(
      "This phone type isn't linked to a shipment yet.",
      "MODEL_NOT_LINKED",
    );
  }

  let target = requestedShipmentId
    ? links.find((link) => link.shipmentId === requestedShipmentId)
    : undefined;
  if (!target) {
    if (requestedShipmentId) {
      throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");
    }
    // Prefer an active shipment; otherwise the newest link.
    target = links.find((link) => link.status === "active") ?? links[links.length - 1];
  }

  if (target.status === "completed") {
    if (!isManager) {
      logPermissionDenied(req, {
        entityType: "shipment",
        entityId: target.shipmentId,
        details: {
          reason: "shipment_completed",
          shipmentStatus: target.status,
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
          cost: target.cost ?? null,
          // Ownership is per unit: a shared phone type can sit on several
          // shipments, so the IMEI records which shipment it arrived on.
          shipmentId: target.shipmentId,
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
        shipmentId: target.shipmentId,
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
        shipmentId: target.shipmentId,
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
    shipmentId: target.shipmentId,
  });
});
