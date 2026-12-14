import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { inventoryItems, phoneModels, shipments } from "../../db/schema";
import { MESSAGES, shipmentFormSchema } from "../../../src/lib/validation";
import { notFound, parseBody, parseId } from "../errors";

export const shipmentsRouter = Router();

shipmentsRouter.get("/shipments", (_req, res) => {
  const rows = db
    .select({
      id: shipments.id,
      shipmentDate: shipments.shipmentDate,
      supplierName: shipments.supplierName,
      notes: shipments.notes,
      modelCount: sql<number>`count(distinct ${phoneModels.id})`,
      totalUnits: sql<number>`count(${inventoryItems.id})`,
      inStock: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'sold' then 1 else 0 end), 0)`,
    })
    .from(shipments)
    .leftJoin(phoneModels, eq(phoneModels.shipmentId, shipments.id))
    .leftJoin(inventoryItems, eq(inventoryItems.phoneModelId, phoneModels.id))
    .groupBy(shipments.id)
    .orderBy(desc(shipments.shipmentDate), desc(shipments.id))
    .all();

  res.json(
    rows.map((row) => ({
      ...row,
      modelCount: Number(row.modelCount),
      totalUnits: Number(row.totalUnits),
      inStock: Number(row.inStock),
      sold: Number(row.sold),
    })),
  );
});

shipmentsRouter.post("/shipments", (req, res) => {
  const input = parseBody(shipmentFormSchema, req.body);
  const notes = input.notes && input.notes.length > 0 ? input.notes : null;

  const created = db
    .insert(shipments)
    .values({
      shipmentDate: input.shipmentDate,
      supplierName: input.supplierName,
      notes,
    })
    .returning()
    .get();

  res.status(201).json({
    ...created,
    modelCount: 0,
    totalUnits: 0,
    inStock: 0,
    sold: 0,
  });
});

shipmentsRouter.get("/shipments/:id", (req, res) => {
  const id = parseId(req.params.id, "shipment id");

  const shipment = db.select().from(shipments).where(eq(shipments.id, id)).get();
  if (!shipment) throw notFound(MESSAGES.shipmentNotFound, "SHIPMENT_NOT_FOUND");

  const models = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      unitPrice: phoneModels.unitPrice,
      createdAt: phoneModels.createdAt,
      total: sql<number>`count(${inventoryItems.id})`,
      inStock: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'sold' then 1 else 0 end), 0)`,
    })
    .from(phoneModels)
    .leftJoin(inventoryItems, eq(inventoryItems.phoneModelId, phoneModels.id))
    .where(eq(phoneModels.shipmentId, id))
    .groupBy(phoneModels.id)
    .orderBy(asc(phoneModels.id))
    .all();

  const items = db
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
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(eq(phoneModels.shipmentId, id))
    .orderBy(asc(inventoryItems.imei))
    .all();

  res.json({
    ...shipment,
    models: models.map((model) => ({
      ...model,
      total: Number(model.total),
      inStock: Number(model.inStock),
      sold: Number(model.sold),
      imeis: items.filter((item) => item.phoneModelId === model.id),
    })),
  });
});
