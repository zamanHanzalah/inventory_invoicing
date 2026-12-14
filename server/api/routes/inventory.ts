import { Router } from "express";
import { and, desc, eq, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import { inventoryItems, orders, phoneModels, shipments } from "../../db/schema";

export const inventoryRouter = Router();

inventoryRouter.get("/inventory", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const modelIdRaw = typeof req.query.modelId === "string" ? req.query.modelId : "";

  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 25));

  const filters: SQL[] = [];
  if (q) {
    const pattern = `%${q}%`;
    const textMatch = or(
      like(inventoryItems.imei, pattern),
      like(phoneModels.modelName, pattern),
    );
    if (textMatch) filters.push(textMatch);
  }
  if (status === "in_stock" || status === "sold") {
    filters.push(eq(inventoryItems.status, status));
  }
  const modelId = Number(modelIdRaw);
  if (modelIdRaw && Number.isInteger(modelId) && modelId > 0) {
    filters.push(eq(inventoryItems.phoneModelId, modelId));
  }

  const where = filters.length > 0 ? and(...filters) : undefined;

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(where)
    .get();

  const items = db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      receivedAt: inventoryItems.receivedAt,
      soldAt: inventoryItems.soldAt,
      orderId: inventoryItems.orderId,
      phoneModelId: inventoryItems.phoneModelId,
      modelName: phoneModels.modelName,
      unitPrice: phoneModels.unitPrice,
      supplierName: shipments.supplierName,
      shipmentDate: shipments.shipmentDate,
      orderNumber: orders.orderNumber,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .leftJoin(orders, eq(orders.id, inventoryItems.orderId))
    .where(where)
    .orderBy(desc(inventoryItems.receivedAt), desc(inventoryItems.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all();

  const counts = db
    .select({
      inStock: sql<number>`coalesce(sum(case when status = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when status = 'sold' then 1 else 0 end), 0)`,
    })
    .from(inventoryItems)
    .get();

  res.json({
    items,
    total: Number(totalRow?.count ?? 0),
    page,
    pageSize,
    counts: {
      inStock: Number(counts?.inStock ?? 0),
      sold: Number(counts?.sold ?? 0),
    },
  });
});
