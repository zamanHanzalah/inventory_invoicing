import { Router } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { users } from "../../db/schema";
import {
  USER_ROLES,
  userCreateInputSchema,
  userPasswordInputSchema,
  userUpdateInputSchema,
} from "../../../src/lib/validation";
import { badRequest, conflict, notFound, parseBody, parseId } from "../errors";
import { logAudit } from "../audit";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
import {
  combine,
  firstString,
  offsetOf,
  paged,
  parseListQuery,
  resolveSort,
  textMatch,
} from "../query";
import { hashPassword } from "../../auth/passwords";

export const usersRouter = Router();

usersRouter.use("/users", requireAuth, requireManager);

function safeUser(user: {
  id: number;
  username: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

usersRouter.get("/users", (req, res) => {
  const list = parseListQuery(req);
  const roleRaw = firstString(req.query.role).trim();
  const statusRaw = firstString(req.query.status).trim();

  const filters = combine([
    textMatch(list.q, [users.username]),
    roleRaw && (USER_ROLES as readonly string[]).includes(roleRaw)
      ? eq(users.role, roleRaw)
      : undefined,
    statusRaw === "active"
      ? eq(users.isActive, true)
      : statusRaw === "inactive"
        ? eq(users.isActive, false)
        : undefined,
  ]);

  const sort = resolveSort(
    {
      username: users.username,
      role: users.role,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    },
    req,
    "username",
    "asc",
  );

  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(filters)
    .get();

  const items = db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(filters)
    .orderBy(sort.dir === "asc" ? asc(sort.column) : desc(sort.column), asc(users.id))
    .limit(list.pageSize)
    .offset(offsetOf(list))
    .all();

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

usersRouter.post("/users", (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(userCreateInputSchema, req.body);
  const username = input.username.trim();

  const existing = db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = ${username.toLowerCase()}`)
    .get();
  if (existing) {
    throw conflict("That username is already taken.", "USERNAME_TAKEN", "username");
  }

  const now = new Date().toISOString();
  const created = db
    .insert(users)
    .values({
      username,
      passwordHash: hashPassword(input.password),
      role: input.role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  logAudit({
    userId: actor.id,
    action: "user.create",
    entityType: "user",
    entityId: created.id,
    details: { username: created.username, role: created.role },
  });
  res.status(201).json(safeUser(created));
});

usersRouter.patch("/users/:id", (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "user id");
  const target = db.select().from(users).where(eq(users.id, id)).get();
  if (!target) throw notFound("User not found.", "USER_NOT_FOUND");

  const input = parseBody(userUpdateInputSchema, req.body);
  const nextRole = input.role ?? target.role;
  const nextActive = input.isActive ?? target.isActive;

  if (!nextActive && target.id === actor.id) {
    throw badRequest("You cannot deactivate your own account.", "isActive");
  }
  if (nextRole !== target.role && target.id === actor.id) {
    throw badRequest("You cannot change your own role.", "role");
  }

  const losesAdmin =
    target.role === "admin" && target.isActive && (nextRole !== "admin" || !nextActive);
  if (losesAdmin) {
    const admins = db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
      .get();
    if (Number(admins?.count ?? 0) <= 1) {
      throw badRequest(
        "At least one active admin account must remain.",
        nextRole !== "admin" ? "role" : "isActive",
      );
    }
  }

  const updated = db
    .update(users)
    .set({ role: nextRole, isActive: nextActive, updatedAt: new Date().toISOString() })
    .where(eq(users.id, id))
    .returning()
    .get();

  if (nextRole !== target.role) {
    logAudit({
      userId: actor.id,
      action: "user.role_change",
      entityType: "user",
      entityId: id,
      details: { username: target.username, from: target.role, to: nextRole },
    });
  }
  if (nextActive !== target.isActive) {
    logAudit({
      userId: actor.id,
      action: "user.update",
      entityType: "user",
      entityId: id,
      details: { username: target.username, isActive: nextActive },
    });
  }

  res.json(safeUser(updated));
});

usersRouter.post("/users/:id/password", (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "user id");
  const target = db.select().from(users).where(eq(users.id, id)).get();
  if (!target) throw notFound("User not found.", "USER_NOT_FOUND");

  const input = parseBody(userPasswordInputSchema, req.body);
  db.update(users)
    .set({ passwordHash: hashPassword(input.password), updatedAt: new Date().toISOString() })
    .where(eq(users.id, id))
    .run();

  logAudit({
    userId: actor.id,
    action: "user.password_reset",
    entityType: "user",
    entityId: id,
    details: { username: target.username },
  });
  res.json({ ok: true });
});
