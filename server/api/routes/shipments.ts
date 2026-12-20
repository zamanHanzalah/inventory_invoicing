import { Router } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  phoneModels,
  shipmentPhoneModels,
  shipments,
  suppliers,
} from "../../db/schema";
import {
  MESSAGES,
  SHIPMENT_STATUSES,
  shipmentFormSchema,
  shipmentStatusUpdateSchema,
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
