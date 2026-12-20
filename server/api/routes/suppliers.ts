import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { shipments, suppliers } from "../../db/schema";
import { supplierInputSchema } from "../../../src/lib/validation";
import { conflict, notFound, parseBody, parseId } from "../errors";
import { logAudit } from "../audit";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
import {
  combine,
  offsetOf,
  paged,
  parseListQuery,
  resolveSort,
  textMatch,
} from "../query";
import { normalizePartyInput } from "../partyInput";

export const suppliersRouter = Router();

// Suppliers are entirely admin/manager territory.
suppliersRouter.use("/suppliers", requireAuth, requireManager);

suppliersRouter.get("/suppliers", async (req, res) => {
  const list = parseListQuery(req);
  const filters = combine([
    textMatch(list.q, [
      suppliers.name,
      suppliers.contactPerson,
      suppliers.phone,
      suppliers.email,
    ]),
  ]);
  const sort = resolveSort(
    {
      name: suppliers.name,
      createdAt: suppliers.createdAt,
      updatedAt: suppliers.updatedAt,
    },
    req,
    "name",
    "asc",
  );

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(suppliers)
    .where(filters);
  const totalRow = totalRows[0];
  const items = await db
    .select()
    .from(suppliers)
    .where(filters)
    .orderBy(sort.dir === "asc" ? asc(sort.column) : desc(sort.column), asc(suppliers.id))
    .limit(list.pageSize)
    .offset(offsetOf(list));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

suppliersRouter.post("/suppliers", async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(supplierInputSchema, req.body);
  const data = normalizePartyInput(input);
  const now = new Date().toISOString();

  const [{ id: createdId }] = await db
    .insert(suppliers)
    .values({ ...data, createdAt: now, updatedAt: now })
    .$returningId();
  const created = (await db.select().from(suppliers).where(eq(suppliers.id, createdId)))[0];

  void logAudit({
    userId: actor.id,
    action: "supplier.create",
    entityType: "supplier",
    entityId: created.id,
    details: { name: created.name },
  });
  res.status(201).json(created);
});

suppliersRouter.patch("/suppliers/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "supplier id");
  const existing = (await db.select().from(suppliers).where(eq(suppliers.id, id)))[0];
  if (!existing) throw notFound("Supplier not found.", "SUPPLIER_NOT_FOUND");

  const input = parseBody(supplierInputSchema, req.body);
  const data = normalizePartyInput(input);
  await db
    .update(suppliers)
    .set({ ...data, updatedAt: new Date().toISOString() })
    .where(eq(suppliers.id, id));
  const updated = (await db.select().from(suppliers).where(eq(suppliers.id, id)))[0];

  void logAudit({
    userId: actor.id,
    action: "supplier.update",
    entityType: "supplier",
    entityId: id,
    details: { name: updated.name, previousName: existing.name },
  });
  res.json(updated);
});

suppliersRouter.delete("/suppliers/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "supplier id");
  const existing = (await db.select().from(suppliers).where(eq(suppliers.id, id)))[0];
  if (!existing) throw notFound("Supplier not found.", "SUPPLIER_NOT_FOUND");

  const linkedRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(shipments)
    .where(eq(shipments.supplierId, id));
  const linked = linkedRows[0];
  if (linked && Number(linked.count) > 0) {
    throw conflict(
      "This supplier has shipments and cannot be deleted.",
      "SUPPLIER_IN_USE",
    );
  }

  await db.delete(suppliers).where(eq(suppliers.id, id));
  void logAudit({
    userId: actor.id,
    action: "supplier.delete",
    entityType: "supplier",
    entityId: id,
    details: { name: existing.name },
  });
  res.json({ ok: true });
});
