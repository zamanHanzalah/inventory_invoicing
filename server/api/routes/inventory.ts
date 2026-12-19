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
import { maskImei } from "../mask";

export const inventoryRouter = Router();

inventoryRouter.get("/inventory", requireAuth, async (req, res) => {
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
    shipmentId ? eq(inventoryItems.shipmentId, shipmentId) : undefined,
    dateRangeFilter(inventoryItems.receivedAt, list),
    // Employees can only search the stock they received on active shipments —
    // never the sold-device register of a completed shipment.
    isManager ? undefined : eq(shipments.status, "active"),
  ]);

  const sortColumns: Record<string, SQL | AnyColumn> = {
    receivedAt: inventoryItems.receivedAt,
    imei: inventoryItems.imei,
    modelName: phoneModels.modelName,
    status: inventoryItems.status,
    soldAt: inventoryItems.soldAt,
  };
  const sort = resolveSort(sortColumns, req, "receivedAt", "desc");

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .leftJoin(shipments, eq(shipments.id, inventoryItems.shipmentId))
    .where(filters);
  const totalRow = totalRows[0];

  const rows = await db
    .select({
      id: inventoryItems.id,
      imei: inventoryItems.imei,
      status: inventoryItems.status,
      receivedAt: inventoryItems.receivedAt,
      soldAt: inventoryItems.soldAt,
      orderId: inventoryItems.orderId,
      phoneModelId: inventoryItems.phoneModelId,
      modelName: phoneModels.modelName,
      shipmentId: inventoryItems.shipmentId,
      supplierName: suppliers.name,
      shipmentDate: shipments.shipmentDate,
      orderNumber: orders.orderNumber,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .leftJoin(shipments, eq(shipments.id, inventoryItems.shipmentId))
    .leftJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .leftJoin(orders, eq(orders.id, inventoryItems.orderId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(inventoryItems.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list));

  const items = rows.map((row) => {
    if (isManager) return { ...row, receivedDate: row.receivedAt.slice(0, 10) };

    // Employees get a masked stock view: only the trailing 6 IMEI digits, no
    // supplier, no order/customer linkage and only day-level receipt dates.
    return {
      ...row,
      imei: maskImei(row.imei),
      receivedAt: null,
      receivedDate: row.receivedAt.slice(0, 10),
      supplierName: null,
      shipmentDate: null,
      shipmentId: null,
      orderId: null,
      orderNumber: null,
      unitPrice: null,
    };
  });

  const countsRows = await db
    .select({
      inStock: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'in_stock' then 1 else 0 end), 0)`,
      sold: sql<number>`coalesce(sum(case when ${inventoryItems.status} = 'sold' then 1 else 0 end), 0)`,
    })
    .from(inventoryItems)
    .leftJoin(shipments, eq(shipments.id, inventoryItems.shipmentId))
    .where(isManager ? undefined : eq(shipments.status, "active"));
  const counts = countsRows[0];

  const shipmentOptions = await db
    .select({
      id: shipments.id,
      shipmentDate: shipments.shipmentDate,
      supplierName: suppliers.name,
    })
    .from(shipments)
    .innerJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .where(
      isManager
        ? sql`exists (select 1 from inventory_items ii where ii.shipment_id = ${shipments.id})`
        : combine([
            eq(shipments.status, "active"),
            sql`exists (select 1 from inventory_items ii where ii.shipment_id = ${shipments.id})`,
          ]),
    )
    .orderBy(desc(shipments.shipmentDate), desc(shipments.id));

  const modelOptions = await db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
    })
    .from(phoneModels)
    .orderBy(asc(phoneModels.modelName), asc(phoneModels.id));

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
      shipmentId: null,
      shipmentDate: null,
      supplierName: null,
    })),
  });
});
