import { Router } from "express";
import { asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  orders,
  phoneModels,
  shipments,
  suppliers,
} from "../../db/schema";
import { requireAuth } from "../middleware/auth";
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
import { currentUser } from "../middleware/auth";

export const inventoryRouter = Router();

inventoryRouter.get("/inventory", requireAuth, (req, res) => {
  const actor = currentUser(req);
  const isManager = actor.role === "admin" || actor.role === "manager";
  const list = parseListQuery(req);
  const statusRaw = firstString(req.query.status).trim();
  const modelId = positiveIntParam(req.query.modelId);
  const shipmentId = positiveIntParam(req.query.shipmentId);

  const filters = combine([
    textMatch(list.q, [inventoryItems.imei, phoneModels.modelName]),
    statusRaw === "in_stock" || statusRaw === "sold"
      ? eq(inventoryItems.status, statusRaw)
      : undefined,
    modelId ? eq(inventoryItems.phoneModelId, modelId) : undefined,
    shipmentId ? eq(phoneModels.shipmentId, shipmentId) : undefined,
    dateRangeFilter(inventoryItems.receivedAt, list),
  ]);

  const sortColumns: Record<string, SQL | AnyColumn> = {
    receivedAt: inventoryItems.receivedAt,
    imei: inventoryItems.imei,
    modelName: phoneModels.modelName,
    status: inventoryItems.status,
    soldAt: inventoryItems.soldAt,
    ...(isManager ? { unitPrice: phoneModels.unitPrice } : {}),
  };
  const sort = resolveSort(sortColumns, req, "receivedAt", "desc");

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(filters)
    .get();

  const rows = db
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
      shipmentId: phoneModels.shipmentId,
      supplierName: suppliers.name,
      shipmentDate: shipments.shipmentDate,
      orderNumber: orders.orderNumber,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .leftJoin(orders, eq(orders.id, inventoryItems.orderId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(inventoryItems.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  const items = rows.map((row) => ({
    ...row,
    // Employees get a read-only stock view: no prices, supplier or order links.
    unitPrice: isManager ? row.unitPrice : null,
    supplierName: isManager ? row.supplierName : null,
    orderId: isManager ? row.orderId : null,
    orderNumber: isManager ? row.orderNumber : null,
  }));

  const counts = db
    .select({
      inStock: sql<number>`coalesce(sum(case when status = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when status = 'sold' then 1 else 0 end), 0)`,
    })
    .from(inventoryItems)
    .get();

  // Lightweight shipment filter options. Employees only get active shipments
  // (and no supplier info) since completed shipments aren't available to them.
  const shipmentOptions = db
    .select({
      id: shipments.id,
      shipmentDate: shipments.shipmentDate,
      supplierName: suppliers.name,
    })
    .from(shipments)
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(
      isManager
        ? sql`exists (select 1 from phone_models pm where pm.shipment_id = ${shipments.id})`
        : combine([
            eq(shipments.status, "active"),
            sql`exists (select 1 from phone_models pm where pm.shipment_id = ${shipments.id})`,
          ]),
    )
    .orderBy(desc(shipments.shipmentDate), desc(shipments.id))
    .all();

  // Model filter options are served here so employees never need the
  // manager-only model catalogue endpoint.
  const modelOptions = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
      shipmentId: phoneModels.shipmentId,
      shipmentDate: shipments.shipmentDate,
      supplierName: suppliers.name,
    })
    .from(phoneModels)
    .innerJoin(shipments, eq(shipments.id, phoneModels.shipmentId))
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(isManager ? undefined : eq(shipments.status, "active"))
    .orderBy(asc(phoneModels.modelName), asc(phoneModels.id))
    .all();

  res.json({
    ...paged(items, Number(totalRow?.count ?? 0), list),
    counts: {
      inStock: Number(counts?.inStock ?? 0),
      sold: Number(counts?.sold ?? 0),
    },
    shipments: shipmentOptions.map((option) => ({
      id: option.id,
      shipmentDate: option.shipmentDate,
      supplierName: isManager ? option.supplierName : null,
    })),
    models: modelOptions.map((option) => ({
      id: option.id,
      modelName: option.modelName,
      shipmentId: option.shipmentId,
      shipmentDate: option.shipmentDate,
      supplierName: isManager ? option.supplierName : null,
    })),
  });
});
