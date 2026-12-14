import { Router } from "express";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  orderItems,
  phoneModels,
  shipments,
} from "../../db/schema";
import {
  MESSAGES,
  MAX_IMEI_BATCH,
  normalizeImei,
  phoneModelInputSchema,
} from "../../../src/lib/validation";
import { AppError, badRequest, conflict, notFound, parseBody, parseId } from "../errors";

export const modelsRouter = Router();

type IntakeResult = {
  input: string;
  imei: string;
  ok: boolean;
  message?: string;
};

/** Catalogue list used by the inventory filters. */
modelsRouter.get("/models", (_req, res) => {
  const rows = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      unitPrice: phoneModels.unitPrice,
      shipmentId: phoneModels.shipmentId,
      supplierName: shipments.supplierName,
      shipmentDate: shipments.shipmentDate,
      total: sql<number>`count(${inventoryItems.id})`,
      inStock: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'sold' then 1 else 0 end), 0)`,
    })
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .leftJoin(inventoryItems, eq(inventoryItems.phoneModelId, phoneModels.id))
    .groupBy(phoneModels.id)
    .orderBy(asc(phoneModels.modelName), asc(phoneModels.id))
    .all();

  res.json(
    rows.map((row) => ({
      ...row,
      total: Number(row.total),
      inStock: Number(row.inStock),
      sold: Number(row.sold),
    })),
  );
});

modelsRouter.post("/shipments/:id/models", (req, res) => {
  const shipmentId = parseId(req.params.id, "shipment id");
  const input = parseBody(phoneModelInputSchema, req.body);

  const shipment = db
    .select({ id: shipments.id })
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .get();
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");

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

  res.status(201).json({ ...created, total: 0, inStock: 0, sold: 0, imeis: [] });
});

modelsRouter.delete("/models/:id", (req, res) => {
  const id = parseId(req.params.id, "model id");

  const model = db
    .select({ id: phoneModels.id })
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

  db.delete(phoneModels).where(eq(phoneModels.id, id)).run();
  res.json({ ok: true });
});

modelsRouter.get("/models/:id/imeis", (req, res) => {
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

/** IMEI intake: accepts { imei } or { imeis: [...] }. */
modelsRouter.post("/models/:id/imeis", (req, res) => {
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
    .select()
    .from(phoneModels)
    .where(eq(phoneModels.id, id))
    .get();
  if (!model) throw notFound(MESSAGES.modelNotFound, "MODEL_NOT_FOUND");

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

  if (single && !results[0].ok) {
    const message = results[0].message ?? MESSAGES.imeiFormat;
    if (message === MESSAGES.imeiDuplicate) {
      throw conflict(message, "IMEI_DUPLICATE", "imei");
    }
    throw new AppError(400, "IMEI_INVALID", message, { field: "imei" });
  }

  const added = results.filter((entry) => entry.ok).length;
  res.status(added > 0 ? 201 : 200).json({
    added,
    rejected: results.length - added,
    results,
  });
});
