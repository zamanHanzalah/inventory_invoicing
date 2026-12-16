import { Router } from "express";
import { asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  orders,
  phoneModels,
  shipmentPhoneModels,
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
    shipmentId
      ? sql`exists (select 1 from shipment_phone_models spm where spm.phone_model_id = ${inventoryItems.phoneModelId} and spm.shipment_id = ${shipmentId})`
      : undefined,
    dateRangeFilter(inventoryItems.receivedAt, list),
  ]);

  const sortColumns: Record<string, SQL | AnyColumn> = {
    receivedAt: inventoryItems.receivedAt,
    imei: inventoryItems.imei,
    modelName: phoneModels.modelName,
    status: inventoryItems.status,
    soldAt: inventoryItems.soldAt,
  };
  const sort = resolveSort(sortColumns, req, "receivedAt", "desc");

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .where(filters)
    .get();

  // Origin shipment is derived from the shared phone type's link table
  // (most recent linked shipment). Employees never see supplier details.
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
      shipmentId: sql<number | null>`(
        select spm.shipment_id from shipment_phone_models spm
        where spm.phone_model_id = ${inventoryItems.phoneModelId}
        order by spm.id desc limit 1
      )`,
      supplierName: suppliers.name,
      shipmentDate: shipments.shipmentDate,
      orderNumber: orders.orderNumber,
    })
    .from(inventoryItems)
    .innerJoin(phoneModels, eq(phoneModels.id, inventoryItems.phoneModelId))
    .leftJoin(
      shipments,
      sql`${shipments.id} = (
        select spm.shipment_id from shipment_phone_models spm
        where spm.phone_model_id = ${inventoryItems.phoneModelId}
        order by spm.id desc limit 1
      )`,
    )
    .leftJoin(suppliers, eq(suppliers.id, shipments.supplierId))
    .leftJoin(orders, eq(orders.id, inventoryItems.orderId))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(inventoryItems.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  const items = rows.map((row) => {
    if (isManager) return { ...row, unitPrice: null };

    // Employees get a read-only stock view: no prices, supplier or order links.
    // Sanitized fields are returned as null so clients never read them.
    return {
      ...row,
      supplierName: null,
      shipmentDate: null,
      orderId: null,
      orderNumber: null,
      unitPrice: null,
    };
  });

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
        ? sql`exists (select 1 from shipment_phone_models spm where spm.shipment_id = ${shipments.id})`
        : combine([
            eq(shipments.status, "active"),
            sql`exists (select 1 from shipment_phone_models spm where spm.shipment_id = ${shipments.id})`,
          ]),
    )
    .orderBy(desc(shipments.shipmentDate), desc(shipments.id))
    .all();

  // Phone type filter options come from the shared catalogue so employees
  // never need the manager-only /models endpoint.
  const modelOptions = db
    .select({
      id: phoneModels.id,
      modelName: phoneModels.modelName,
    })
    .from(phoneModels)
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
      shipmentId: null,
      shipmentDate: null,
      supplierName: null,
    })),
  });
});
