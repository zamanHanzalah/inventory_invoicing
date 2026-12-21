import { Router } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  phoneModels,
  shipmentPhoneModels,
  shipments,
  suppliers,
  type LedgerDb,
} from "../../db/schema";
import {
  MAX_BULK_IMPORT_ROWS,
  MESSAGES,
  SHIPMENT_STATUSES,
  bulkImportCheckSchema,
  bulkImportCommitSchema,
  shipmentFormSchema,
  shipmentStatusUpdateSchema,
  type ImportOutcome,
  type ShipmentStatus,
} from "../../../src/lib/validation";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseBody,
  parseId,
} from "../errors";
import { logAudit, logPermissionDenied } from "../audit";
import { maskImei } from "../mask";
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

export const shipmentsRouter = Router();

shipmentsRouter.use("/shipments", requireAuth);

function isManagerRole(role: string): boolean {
  return role === "admin" || role === "manager";
}

const shipmentListSelect = {
  id: shipments.id,
  shipmentDate: shipments.shipmentDate,
  supplierId: shipments.supplierId,
  supplierName: suppliers.name,
  notes: shipments.notes,
  status: shipments.status,
  modelCount: sql<number>`(select count(distinct ii.phone_model_id) from inventory_items ii where ii.shipment_id = ${shipments.id})`,
  totalUnits: sql<number>`(select count(*) from inventory_items ii where ii.shipment_id = ${shipments.id})`,
  inStock: sql<number>`(select count(*) from inventory_items ii where ii.shipment_id = ${shipments.id} and ii.status = 'in_stock')`,
  sold: sql<number>`(select count(*) from inventory_items ii where ii.shipment_id = ${shipments.id} and ii.status = 'sold')`,
};

function mapShipmentRow<T extends Record<string, unknown>>(row: T) {
  return {
    ...row,
    modelCount: Number(row.modelCount ?? 0),
    totalUnits: Number(row.totalUnits ?? 0),
    inStock: Number(row.inStock ?? 0),
    sold: Number(row.sold ?? 0),
  };
}

shipmentsRouter.get("/shipments", async (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const list = parseListQuery(req);
  const supplierId = positiveIntParam(req.query.supplierId);
  const statusRaw = firstString(req.query.status).trim() as ShipmentStatus;
  const requestedStatus =
    (SHIPMENT_STATUSES as readonly string[]).includes(statusRaw) && statusRaw
      ? statusRaw
      : undefined;

  const filters = combine([
    textMatch(
      list.q,
      isManager
        ? [suppliers.name, shipments.notes, shipments.shipmentDate]
        : [
            shipments.notes,
            shipments.shipmentDate,
            sql`CONCAT('SHP-', LPAD(${shipments.id}, 4, '0'))`,
          ],
    ),
    isManager && supplierId ? eq(shipments.supplierId, supplierId) : undefined,
    dateRangeFilter(shipments.shipmentDate, list),
    isManager
      ? requestedStatus
        ? eq(shipments.status, requestedStatus)
        : undefined
      : eq(shipments.status, "active"),
  ]);

  const sort = resolveSort(
    {
      shipmentDate: shipments.shipmentDate,
      id: shipments.id,
      status: shipments.status,
      ...(isManager ? { supplier: suppliers.name } : {}),
    },
    req,
    "shipmentDate",
    "desc",
  );

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(shipments)
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(filters);
  const totalRow = totalRows[0];

  const rows = await db
    .select(shipmentListSelect)
    .from(shipments)
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(shipments.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list));

  res.json(
    paged(
      rows.map((row) => ({
        ...mapShipmentRow(row),
        supplierId: isManager ? row.supplierId : null,
        supplierName: isManager ? row.supplierName : null,
      })),
      Number(totalRow?.count ?? 0),
      list,
    ),
  );
});

shipmentsRouter.post("/shipments", requireManager, async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(shipmentFormSchema, req.body);
  const notes = input.notes && input.notes.length > 0 ? input.notes : null;

  const supplier = (
    await db
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(eq(suppliers.id, input.supplierId))
  )[0];
  if (!supplier) {
    throw badRequest("Select an existing supplier.", "supplierId");
  }

  const [{ id: createdId }] = await db
    .insert(shipments)
    .values({
      shipmentDate: input.shipmentDate,
      supplierId: supplier.id,
      notes,
      status: "active",
    })
    .$returningId();
  const created = (await db.select().from(shipments).where(eq(shipments.id, createdId)))[0];

  void logAudit({
    userId: actor.id,
    action: "shipment.create",
    entityType: "shipment",
    entityId: created.id,
    details: {
      shipmentId: created.id,
      shipmentDate: created.shipmentDate,
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: created.status,
    },
  });

  res.status(201).json({
    ...created,
    supplierName: supplier.name,
    modelCount: 0,
    totalUnits: 0,
    inStock: 0,
    sold: 0,
  });
});

shipmentsRouter.get("/shipments/:id", async (req, res) => {
  const actor = currentUser(req);
  const isManager = isManagerRole(actor.role);
  const id = parseId(req.params.id, "shipment id");

  const shipment = (
    await db
      .select({
        id: shipments.id,
        shipmentDate: shipments.shipmentDate,
        supplierId: shipments.supplierId,
        supplierName: suppliers.name,
        supplierContactPerson: suppliers.contactPerson,
        supplierPhone: suppliers.phone,
        supplierEmail: suppliers.email,
        notes: shipments.notes,
        status: shipments.status,
      })
      .from(shipments)
      .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
      .where(eq(shipments.id, id))
  )[0];
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");

  if (!isManager && shipment.status !== "active") {
    logPermissionDenied(req, {
      entityType: "shipment",
      entityId: id,
      details: { reason: "shipment_not_active", shipmentStatus: shipment.status },
    });
    throw forbidden(MESSAGES.shipmentCompletedForbidden);
  }

  const models = await db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      createdAt: phoneModels.createdAt,
      cost: shipmentPhoneModels.cost,
      total: sql<number>`count(${inventoryItems.id})`,
      inStock: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'sold' then 1 else 0 end), 0)`,
    })
    .from(shipmentPhoneModels)
    .innerJoin(phoneModels, eq(phoneModels.id, shipmentPhoneModels.phoneModelId))
    .leftJoin(
      inventoryItems,
      and(
        eq(inventoryItems.phoneModelId, phoneModels.id),
        eq(inventoryItems.shipmentId, shipmentPhoneModels.shipmentId),
      ),
    )
    .where(eq(shipmentPhoneModels.shipmentId, id))
    .groupBy(
      phoneModels.id,
      phoneModels.modelName,
      phoneModels.createdAt,
      shipmentPhoneModels.id,
      shipmentPhoneModels.cost,
    )
    .orderBy(asc(shipmentPhoneModels.id));

  const items = await db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      receivedAt: inventoryItems.receivedAt,
      soldAt: inventoryItems.soldAt,
      orderId: inventoryItems.orderId,
      phoneModelId: inventoryItems.phoneModelId,
    })
    .from(inventoryItems)
    .where(eq(inventoryItems.shipmentId, id))
    .orderBy(asc(inventoryItems.imei));

  res.json({
    ...shipment,
    supplierId: isManager ? shipment.supplierId : null,
    supplierName: isManager ? shipment.supplierName : null,
    supplierContactPerson: isManager ? shipment.supplierContactPerson : null,
    supplierPhone: isManager ? shipment.supplierPhone : null,
    supplierEmail: isManager ? shipment.supplierEmail : null,
    models: models.map((model) => ({
      ...model,
      cost: isManager ? model.cost : null,
      total: Number(model.total),
      inStock: Number(model.inStock),
      sold: Number(model.sold),
      imeis: items
        .filter((item) => item.phoneModelId === model.id)
        .map((item) => ({
          ...item,
          imei: isManager ? item.imei : maskImei(item.imei),
          orderId: isManager ? item.orderId : null,
        })),
    })),
  });
});

shipmentsRouter.patch("/shipments/:id/status", requireManager, async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "shipment id");
  const input = parseBody(shipmentStatusUpdateSchema, req.body);

  const current = (
    await db
      .select({
        id: shipments.id,
        shipmentDate: shipments.shipmentDate,
        supplierId: shipments.supplierId,
        supplierName: suppliers.name,
        status: shipments.status,
      })
      .from(shipments)
      .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
      .where(eq(shipments.id, id))
  )[0];
  if (!current) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");

  if (current.status === input.status) {
    res.json(current);
    return;
  }

  await db.update(shipments).set({ status: input.status }).where(eq(shipments.id, id));

  void logAudit({
    userId: actor.id,
    action: input.status === "completed" ? "shipment.complete" : "shipment.reactivate",
    entityType: "shipment",
    entityId: id,
    details: {
      shipmentId: id,
      from: current.status,
      to: input.status,
      supplierId: current.supplierId,
      supplierName: current.supplierName,
    },
  });

  res.json({ ...current, status: input.status });
});

shipmentsRouter.delete("/shipments/:id", requireManager, async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "shipment id");

  const shipment = (
    await db
      .select({
        id: shipments.id,
        status: shipments.status,
        supplierId: shipments.supplierId,
        shipmentDate: shipments.shipmentDate,
      })
      .from(shipments)
      .where(eq(shipments.id, id))
  )[0];
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");

  if (shipment.status !== "active") {
    throw conflict(MESSAGES.shipmentNotDeletable, "SHIPMENT_NOT_ACTIVE");
  }

  const soldRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .where(
      and(eq(inventoryItems.shipmentId, id), eq(inventoryItems.status, "sold")),
    );
  const soldCount = Number(soldRows[0]?.count ?? 0);

  if (soldCount > 0) {
    throw conflict(MESSAGES.shipmentHasSold, "SHIPMENT_HAS_SOLD");
  }

  let removedImeis = 0;
  let removedModels = 0;
  await db.transaction(async (tx) => {
    const [imeiResult] = await tx
      .delete(inventoryItems)
      .where(eq(inventoryItems.shipmentId, id));
    removedImeis = Number(imeiResult.affectedRows ?? 0);
    const [linkResult] = await tx
      .delete(shipmentPhoneModels)
      .where(eq(shipmentPhoneModels.shipmentId, id));
    removedModels = Number(linkResult.affectedRows ?? 0);
    await tx.delete(shipments).where(eq(shipments.id, id));
  });

  void logAudit({
    userId: actor.id,
    action: "shipment.delete",
    entityType: "shipment",
    entityId: id,
    details: {
      shipmentId: id,
      shipmentDate: shipment.shipmentDate,
      supplierId: shipment.supplierId,
      removedModels,
      removedImeis,
    },
  });

  res.json({ ok: true });
});

/* ------------------------------------------------ bulk Excel IMEI import */

const BULK_LOOKUP_CHUNK = 500;
const BULK_INSERT_CHUNK = 250;
const BULK_AUDIT_SKIP_CAP = 200;
const REASON_TEXT: Record<ImportOutcome, string> = {
  invalid_format: "Invalid IMEI (must be 15 numeric digits)",
  missing_model: "Missing model name",
  duplicate_in_file: "Duplicate IMEI in file",
  already_in_db: "IMEI already in inventory",
  already_sold: "IMEI already sold",
};

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function activeShipmentOrThrow(dbh: LedgerDb, shipmentId: number) {
  const shipment = (
    await dbh
      .select({ id: shipments.id, status: shipments.status })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
  )[0];
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");
  if (shipment.status !== "active") {
    throw conflict(MESSAGES.shipmentCompleted, "SHIPMENT_COMPLETED");
  }
  return shipment;
}

/** Finds a shared phone type by name (case-insensitive, normalized). */
async function findPhoneTypeByName(dbh: LedgerDb, name: string) {
  const rows = await dbh
    .select()
    .from(phoneModels)
    .where(sql`lower(${phoneModels.modelName}) = lower(${name})`);
  return rows[0];
}

/**
 * Pre-check for the preview: reports which IMEIs already exist (in stock vs
 * sold) and whether each model name matches an existing phone type on this
 * shipment. Manager-only; the commit endpoint re-validates everything.
 */
shipmentsRouter.post(
  "/shipments/:id/bulk-import/check",
  requireManager,
  async (req, res) => {
    const shipmentId = parseId(req.params.id, "shipment id");
    const input = parseBody(bulkImportCheckSchema, req.body);
    await activeShipmentOrThrow(db, shipmentId);

    const modelNames = Array.from(
      new Set(input.modelNames.map((n) => n.trim()).filter(Boolean)),
    );
    const imeis = Array.from(new Set(input.imeis.map((n) => n.trim()).filter(Boolean)));

    const models: Array<{
      name: string;
      matchedModelId: number | null;
      matchedModelName: string | null;
      onShipment: boolean;
      existingCost: number | null;
    }> = [];

    for (const name of modelNames) {
      const phoneType = await findPhoneTypeByName(db, name);
      let onShipment = false;
      let existingCost: number | null = null;
      if (phoneType) {
        const link = (
          await db
            .select({ cost: shipmentPhoneModels.cost })
            .from(shipmentPhoneModels)
            .where(
              and(
                eq(shipmentPhoneModels.shipmentId, shipmentId),
                eq(shipmentPhoneModels.phoneModelId, phoneType.id),
              ),
            )
        )[0];
        if (link) {
          onShipment = true;
          existingCost = link.cost ?? null;
        }
      }
      models.push({
        name,
        matchedModelId: phoneType?.id ?? null,
        matchedModelName: phoneType?.modelName ?? null,
        onShipment,
        existingCost,
      });
    }

    const alreadyInDb: string[] = [];
    const alreadySold: string[] = [];
    for (const batch of chunk(imeis, BULK_LOOKUP_CHUNK)) {
      const found = await db
        .select({ imei: inventoryItems.imei, status: inventoryItems.status })
        .from(inventoryItems)
        .where(inArray(inventoryItems.imei, batch));
      for (const row of found) {
        if (row.status === "sold") alreadySold.push(row.imei);
        else alreadyInDb.push(row.imei);
      }
    }

    res.json({
      models,
      imeis: { alreadyInDb, alreadySold },
      counts: { alreadyInDb: alreadyInDb.length, alreadySold: alreadySold.length },
    });
  },
);

type BulkSkippedDetail = {
  modelIndex: number;
  sheetIndex: number;
  sheetName: string;
  rowNumber: number;
  imei: string;
  outcome: ImportOutcome;
  reason: string;
};

/**
 * Bulk import IMEIs from a parsed spreadsheet. Re-validates everything inside
 * one transaction: creates/reuses phone types (case-insensitive), links them to
 * the shipment with the supplied cost, and inserts the valid IMEIs with the
 * cost snapshotted. Writes one grouped audit row.
 */
shipmentsRouter.post(
  "/shipments/:id/bulk-import",
  requireManager,
  async (req, res) => {
    const actor = currentUser(req);
    const shipmentId = parseId(req.params.id, "shipment id");
    const input = parseBody(bulkImportCommitSchema, req.body);
    const sheetNames = Array.isArray(input.sheets) ? input.sheets : [];

    const shipment = await activeShipmentOrThrow(db, shipmentId);
    const nowIso = new Date().toISOString();

    type ResolvedModel = {
      id: number;
      name: string;
      cost: number;
      created: boolean;
      importedCount: number;
    };

    const result = await db.transaction(async (tx) => {
      const skippedDetails: BulkSkippedDetail[] = [];
      const counts = {
        invalidFormat: 0,
        missingModel: 0,
        duplicateInFile: 0,
        alreadyInDb: 0,
        alreadySold: 0,
      };
      const pushSkip = (entry: Omit<BulkSkippedDetail, "reason">, reason: string) => {
        skippedDetails.push({ ...entry, reason });
      };

      // 1. Classify rows (format, missing model, duplicate in file).
      const seenInFile = new Set<string>();
      const candidates: Array<{
        modelIndex: number;
        sheetIndex: number;
        rowNumber: number;
        imei: string;
      }> = [];

      for (const [modelIndex, sheetIndex, rowNumber, rawImei] of input.rows) {
        const imei = String(rawImei ?? "")
          .replace(/[\s-]/g, "")
          .trim();
        if (!/^\d{15}$/.test(imei)) {
          counts.invalidFormat += 1;
          pushSkip(
            {
              modelIndex,
              sheetIndex,
              sheetName: sheetNames[sheetIndex] ?? `Sheet ${sheetIndex + 1}`,
              rowNumber,
              imei,
              outcome: "invalid_format",
            },
            REASON_TEXT.invalid_format,
          );
          continue;
        }
        const modelValue = input.models[modelIndex];
        if (!modelValue || modelValue.name.trim() === "") {
          counts.missingModel += 1;
          pushSkip(
            {
              modelIndex,
              sheetIndex,
              sheetName: sheetNames[sheetIndex] ?? `Sheet ${sheetIndex + 1}`,
              rowNumber,
              imei,
              outcome: "missing_model",
            },
            REASON_TEXT.missing_model,
          );
          continue;
        }
        if (seenInFile.has(imei)) {
          counts.duplicateInFile += 1;
          pushSkip(
            {
              modelIndex,
              sheetIndex,
              sheetName: sheetNames[sheetIndex] ?? `Sheet ${sheetIndex + 1}`,
              rowNumber,
              imei,
              outcome: "duplicate_in_file",
            },
            REASON_TEXT.duplicate_in_file,
          );
          continue;
        }
        seenInFile.add(imei);
        candidates.push({ modelIndex, sheetIndex, rowNumber, imei });
      }

      // 2. Check existing IMEIs (already in DB / already sold).
      const existingByImei = new Map<string, "in_stock" | "sold">();
      for (const batch of chunk(
        candidates.map((c) => c.imei),
        BULK_LOOKUP_CHUNK,
      )) {
        const found = await tx
          .select({ imei: inventoryItems.imei, status: inventoryItems.status })
          .from(inventoryItems)
          .where(inArray(inventoryItems.imei, batch));
        for (const row of found) {
          existingByImei.set(row.imei, row.status === "sold" ? "sold" : "in_stock");
        }
      }

      const eligible: Array<{
        modelIndex: number;
        sheetIndex: number;
        rowNumber: number;
        imei: string;
      }> = [];
      for (const candidate of candidates) {
        const existingStatus = existingByImei.get(candidate.imei);
        if (existingStatus) {
          const outcome: ImportOutcome =
            existingStatus === "sold" ? "already_sold" : "already_in_db";
          if (outcome === "already_sold") counts.alreadySold += 1;
          else counts.alreadyInDb += 1;
          pushSkip(
            {
              modelIndex: candidate.modelIndex,
              sheetIndex: candidate.sheetIndex,
              sheetName:
                sheetNames[candidate.sheetIndex] ?? `Sheet ${candidate.sheetIndex + 1}`,
              rowNumber: candidate.rowNumber,
              imei: candidate.imei,
              outcome,
            },
            REASON_TEXT[outcome],
          );
          continue;
        }
        eligible.push(candidate);
      }

      // 3. Resolve models that actually have eligible IMEIs + link with cost.
      const usedModelIndexes = new Set(eligible.map((c) => c.modelIndex));
      const resolvedModels: ResolvedModel[] = [];
      const modelIndexToResolved = new Map<number, ResolvedModel>();

      for (let modelIndex = 0; modelIndex < input.models.length; modelIndex += 1) {
        if (!usedModelIndexes.has(modelIndex)) continue;
        const model = input.models[modelIndex];
        const trimmedName = model.name.trim().replace(/\s+/g, " ");
        const key = trimmedName.toLowerCase();
        const already = resolvedModels.find(
          (entry) => entry.name.trim().toLowerCase() === key,
        );
        if (already) {
          modelIndexToResolved.set(modelIndex, already);
          continue;
        }

        let phoneType = await findPhoneTypeByName(tx, trimmedName);
        let created = false;
        if (!phoneType) {
          const [{ id: createdId }] = await tx
            .insert(phoneModels)
            .values({ modelName: trimmedName, createdAt: nowIso })
            .$returningId();
          phoneType = (
            await tx.select().from(phoneModels).where(eq(phoneModels.id, createdId))
          )[0];
          created = true;
        }

        const resolved: ResolvedModel = {
          id: phoneType.id,
          name: phoneType.modelName,
          cost: model.cost,
          created,
          importedCount: 0,
        };
        resolvedModels.push(resolved);
        modelIndexToResolved.set(modelIndex, resolved);

        const link = (
          await tx
            .select({ id: shipmentPhoneModels.id, cost: shipmentPhoneModels.cost })
            .from(shipmentPhoneModels)
            .where(
              and(
                eq(shipmentPhoneModels.shipmentId, shipmentId),
                eq(shipmentPhoneModels.phoneModelId, phoneType.id),
              ),
            )
        )[0];

        if (link) {
          if (link.cost === null || Number(link.cost) !== model.cost) {
            await tx
              .update(shipmentPhoneModels)
              .set({ cost: model.cost })
              .where(eq(shipmentPhoneModels.id, link.id));
            // Hybrid rule: unsold units adopt the new cost, sold units stay locked.
            await tx
              .update(inventoryItems)
              .set({ cost: model.cost })
              .where(
                and(
                  eq(inventoryItems.phoneModelId, phoneType.id),
                  eq(inventoryItems.shipmentId, shipmentId),
                  eq(inventoryItems.status, "in_stock"),
                ),
              );
          }
        } else {
          await tx.insert(shipmentPhoneModels).values({
            shipmentId,
            phoneModelId: phoneType.id,
            cost: model.cost,
            createdAt: nowIso,
          });
        }
      }

      // 4. Insert the eligible IMEIs with the cost snapshotted.
      const toInsert: Array<{
        phoneModelId: number;
        imei: string;
        status: "in_stock";
        receivedAt: string;
        cost: number;
        shipmentId: number;
      }> = [];

      for (const entry of eligible) {
        const resolved = modelIndexToResolved.get(entry.modelIndex);
        if (!resolved) continue;
        resolved.importedCount += 1;
        toInsert.push({
          phoneModelId: resolved.id,
          imei: entry.imei,
          status: "in_stock",
          receivedAt: nowIso,
          cost: resolved.cost,
          shipmentId,
        });
      }

      for (const batch of chunk(toInsert, BULK_INSERT_CHUNK)) {
        await tx.insert(inventoryItems).values(batch);
      }

      return {
        imported: toInsert.length,
        skipped: skippedDetails.length,
        counts,
        skippedDetails,
        resolvedModels,
        shipmentStatus: shipment.status,
      };
    });

    const importedModels = result.resolvedModels.filter(
      (model) => model.importedCount > 0,
    );

    if (result.imported > 0) {
      const modelCostMap: Record<string, { cost: number; imported: number }> = {};
      for (const model of importedModels) {
        modelCostMap[model.name] = { cost: model.cost, imported: model.importedCount };
      }
      void logAudit({
        userId: actor.id,
        action: "bulk_import_imeis",
        entityType: "shipment",
        entityId: shipmentId,
        details: {
          shipmentId,
          shipmentStatus: result.shipmentStatus,
          fileName: input.fileName ?? null,
          models: modelCostMap,
          imported: result.imported,
          skipped: result.skipped,
          counts: {
            invalidFormat: result.counts.invalidFormat,
            missingModel: result.counts.missingModel,
            duplicateInFile: result.counts.duplicateInFile,
            alreadyInDb: result.counts.alreadyInDb,
            alreadySold: result.counts.alreadySold,
          },
          skipReasons: result.skippedDetails
            .slice(0, BULK_AUDIT_SKIP_CAP)
            .map((entry) => ({
              sheet: entry.sheetName,
              row: entry.rowNumber,
              imei: entry.imei,
              reason: entry.outcome,
            })),
          skipReasonsTruncated: result.skippedDetails.length > BULK_AUDIT_SKIP_CAP,
        },
      });
    }

    res.json({
      imported: result.imported,
      skipped: result.skipped,
      modelsImported: importedModels.length,
      models: result.resolvedModels.map((model) => ({
        id: model.id,
        name: model.name,
        cost: model.cost,
        created: model.created,
        importedCount: model.importedCount,
      })),
      skippedReasons: result.skippedDetails,
      counts: result.counts,
    });
  },
);
