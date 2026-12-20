import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { customers, orders } from "../../db/schema";
import { customerInputSchema } from "../../../src/lib/validation";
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

export const customersRouter = Router();

customersRouter.use("/customers", requireAuth, requireManager);

customersRouter.get("/customers", async (req, res) => {
  const list = parseListQuery(req);
  const filters = combine([
    textMatch(list.q, [
      customers.name,
      customers.contactPerson,
      customers.phone,
      customers.email,
    ]),
  ]);
  const sort = resolveSort(
    {
      name: customers.name,
      createdAt: customers.createdAt,
      updatedAt: customers.updatedAt,
    },
    req,
    "name",
    "asc",
  );

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(customers)
    .where(filters);
  const totalRow = totalRows[0];
  const items = await db
    .select()
    .from(customers)
    .where(filters)
    .orderBy(sort.dir === "asc" ? asc(sort.column) : desc(sort.column), asc(customers.id))
    .limit(list.pageSize)
    .offset(offsetOf(list));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

customersRouter.post("/customers", requireAuth, requireManager, async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(customerInputSchema, req.body);
  const data = normalizePartyInput(input);
  const now = new Date().toISOString();

  const [{ id: createdId }] = await db
    .insert(customers)
    .values({ ...data, createdAt: now, updatedAt: now })
    .$returningId();
  const created = (await db.select().from(customers).where(eq(customers.id, createdId)))[0];

  void logAudit({
    userId: actor.id,
    action: "customer.create",
    entityType: "customer",
    entityId: created.id,
    details: { name: created.name },
  });
  res.status(201).json(created);
});

customersRouter.patch("/customers/:id", requireAuth, requireManager, async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "customer id");
  const existing = (await db.select().from(customers).where(eq(customers.id, id)))[0];
  if (!existing) throw notFound("Customer not found.", "CUSTOMER_NOT_FOUND");

  const input = parseBody(customerInputSchema, req.body);
  const data = normalizePartyInput(input);
  await db
    .update(customers)
    .set({ ...data, updatedAt: new Date().toISOString() })
    .where(eq(customers.id, id));
  const updated = (await db.select().from(customers).where(eq(customers.id, id)))[0];

  void logAudit({
    userId: actor.id,
    action: "customer.update",
    entityType: "customer",
    entityId: id,
    details: { name: updated.name, previousName: existing.name },
  });
  res.json(updated);
});

customersRouter.delete("/customers/:id", requireAuth, requireManager, async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "customer id");
  const existing = (await db.select().from(customers).where(eq(customers.id, id)))[0];
  if (!existing) throw notFound("Customer not found.", "CUSTOMER_NOT_FOUND");

  const linkedRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(orders)
    .where(eq(orders.customerId, id));
  const linked = linkedRows[0];
  if (linked && Number(linked.count) > 0) {
    throw conflict(
      "This customer has orders and cannot be deleted.",
      "CUSTOMER_IN_USE",
    );
  }

  await db.delete(customers).where(eq(customers.id, id));
  void logAudit({
    userId: actor.id,
    action: "customer.delete",
    entityType: "customer",
    entityId: id,
    details: { name: existing.name },
  });
  res.json({ ok: true });
});
