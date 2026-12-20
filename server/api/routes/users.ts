import { Router, type Request } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { users } from "../../db/schema";
import {
  MESSAGES,
  USER_ROLES,
  userCreateInputSchema,
  userPasswordInputSchema,
  userUpdateInputSchema,
} from "../../../src/lib/validation";
import { AppError, badRequest, conflict, notFound, parseBody, parseId } from "../errors";
import { logAudit, logPermissionDenied } from "../audit";
import {
  currentUser,
  getActor,
  requireAuth,
  requireManager,
} from "../middleware/auth";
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

/**
 * Admin accounts are strictly admin-managed: a manager can never create,
 * promote, edit, delete or reset the password of an admin. Denials are audited.
 */
function assertCanManageAdminAccounts(req: Request, reason: string): void {
  const actor = getActor(req);
  if (actor?.role === "admin") return;
  logPermissionDenied(req, {
    entityType: "user",
    entityId: null,
    details: { reason },
  });
  throw new AppError(403, "FORBIDDEN", MESSAGES.adminActionForbidden);
}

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

usersRouter.get("/users", async (req, res) => {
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

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(filters);
  const totalRow = totalRows[0];

  const items = await db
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
    .offset(offsetOf(list));

  res.json(paged(items, Number(totalRow?.count ?? 0), list));
});

usersRouter.post("/users", async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(userCreateInputSchema, req.body);
  if (input.role === "admin") {
    assertCanManageAdminAccounts(req, "create_admin");
  }
  const username = input.username.trim();

  const existingRows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = ${username.toLowerCase()}`);
  const existing = existingRows[0];
  if (existing) {
    throw conflict("That username is already taken.", "USERNAME_TAKEN", "username");
  }

  const now = new Date().toISOString();
  const [{ id: createdId }] = await db
    .insert(users)
    .values({
      username,
      passwordHash: hashPassword(input.password),
      role: input.role,
      isActive: true,
      // The password was picked by whoever created the account — the new
      // user must choose their own before using the app.
      mustChangePassword: true,
      createdAt: now,
      updatedAt: now,
    })
    .$returningId();
  const created = (await db.select().from(users).where(eq(users.id, createdId)))[0];

  void logAudit({
    userId: actor.id,
    action: "user.create",
    entityType: "user",
    entityId: created.id,
    details: { username: created.username, role: created.role },
  });
  res.status(201).json(safeUser(created));
});

usersRouter.patch("/users/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "user id");
  const target = (await db.select().from(users).where(eq(users.id, id)))[0];
  if (!target) throw notFound("User not found.", "USER_NOT_FOUND");

  const input = parseBody(userUpdateInputSchema, req.body);
  const nextRole = input.role ?? target.role;
  const nextActive = input.isActive ?? target.isActive;

  if (target.role === "admin" && actor.role !== "admin") {
    assertCanManageAdminAccounts(req, "modify_admin");
  }
  if (nextRole === "admin" && target.role !== "admin") {
    assertCanManageAdminAccounts(req, "promote_to_admin");
  }

  if (!nextActive && target.id === actor.id) {
    throw badRequest("You cannot deactivate your own account.", "isActive");
  }
  if (nextRole !== target.role && target.id === actor.id) {
    throw badRequest("You cannot change your own role.", "role");
  }

  const losesAdmin =
    target.role === "admin" && target.isActive && (nextRole !== "admin" || !nextActive);
  if (losesAdmin) {
    const adminsRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
    const admins = adminsRows[0];
    if (Number(admins?.count ?? 0) <= 1) {
      throw badRequest(
        "At least one active admin account must remain.",
        nextRole !== "admin" ? "role" : "isActive",
      );
    }
  }

  await db
    .update(users)
    .set({ role: nextRole, isActive: nextActive, updatedAt: new Date().toISOString() })
    .where(eq(users.id, id));
  const updated = (await db.select().from(users).where(eq(users.id, id)))[0];

  if (nextRole !== target.role) {
    void logAudit({
      userId: actor.id,
      action: "user.role_change",
      entityType: "user",
      entityId: id,
      details: { username: target.username, from: target.role, to: nextRole },
    });
  }
  if (nextActive !== target.isActive) {
    void logAudit({
      userId: actor.id,
      action: "user.update",
      entityType: "user",
      entityId: id,
      details: { username: target.username, isActive: nextActive },
    });
  }

  res.json(safeUser(updated));
});

usersRouter.post("/users/:id/password", async (req, res) => {
  const actor = currentUser(req);
  const id = parseId(req.params.id, "user id");
  const target = (await db.select().from(users).where(eq(users.id, id)))[0];
  if (!target) throw notFound("User not found.", "USER_NOT_FOUND");

  if (target.role === "admin" && actor.role !== "admin") {
    assertCanManageAdminAccounts(req, "reset_admin_password");
  }
  if (target.id === actor.id) {
    throw badRequest(
      "Use the change-password screen to change your own password.",
      "password",
    );
  }

  const input = parseBody(userPasswordInputSchema, req.body);
  // A password an admin/manager sets is a temporary one: the account must
  // choose its own on the next sign-in.
  await db
    .update(users)
    .set({
      passwordHash: hashPassword(input.password),
      mustChangePassword: true,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(users.id, id));

  void logAudit({
    userId: actor.id,
    action: "user.password_reset",
    entityType: "user",
    entityId: id,
    details: { username: target.username, role: target.role },
  });
  res.json({ ok: true });
});
