import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../db/client";
import { users, type User } from "../../db/schema";
import {
  MESSAGES,
  changePasswordInputSchema,
  loginInputSchema,
} from "../../../src/lib/validation";
import { AppError, badRequest, parseBody } from "../errors";
import { logAudit } from "../audit";
import { hashPassword, verifyPassword } from "../../auth/passwords";
import {
  clearSessionCookie,
  createSessionToken,
  setSessionCookie,
} from "../../auth/session";
import {
  currentUser,
  requireAuth,
  resolveSessionUser,
} from "../middleware/auth";

export const authRouter = Router();

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

type Attempt = { count: number; resetAt: number };
const attempts = new Map<string, Attempt>();

// Used to keep response timing similar when the username does not exist.
const DUMMY_HASH = hashPassword("ledger-timing-dummy-password");

function publicUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isActive: user.isActive,
    usesDefaultPassword:
      user.username === "admin" && verifyPassword("admin", user.passwordHash),
  };
}

function loadUser(id: number): User | undefined {
  return db.select().from(users).where(eq(users.id, id)).get();
}

authRouter.post("/auth/login", (req, res) => {
  const input = parseBody(loginInputSchema, req.body);
  const username = input.username.trim();
  const ip = req.ip ?? "unknown";
  const key = `${ip}|${username.toLowerCase()}`;
  const nowMs = Date.now();

  const entry = attempts.get(key);
  if (entry && entry.resetAt > nowMs && entry.count >= MAX_ATTEMPTS) {
    logAudit({
      action: "login_rate_limited",
      entityType: "auth",
      entityId: username,
      details: { username, ip },
    });
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many failed sign-in attempts. Please try again in a few minutes.",
    );
  }

  const user = db.select().from(users).where(eq(users.username, username)).get();
  const passwordOk = verifyPassword(
    input.password,
    user ? user.passwordHash : DUMMY_HASH,
  );

  if (!user || !passwordOk || !user.isActive) {
    const fresh = !entry || entry.resetAt <= nowMs;
    attempts.set(key, {
      count: fresh ? 1 : entry.count + 1,
      resetAt: fresh ? nowMs + WINDOW_MS : entry.resetAt,
    });
    logAudit({
      userId: user?.id ?? null,
      action: "login_failed",
      entityType: "auth",
      entityId: username,
      details: {
        username,
        ip,
        reason: !user ? "unknown_user" : !passwordOk ? "bad_password" : "inactive",
      },
    });
    throw new AppError(401, "INVALID_CREDENTIALS", MESSAGES.invalidCredentials);
  }

  attempts.delete(key);
  setSessionCookie(res, createSessionToken(user.id, user.passwordHash));
  logAudit({
    userId: user.id,
    action: "login",
    entityType: "auth",
    entityId: user.id,
    details: { username: user.username },
  });
  res.json(publicUser(user));
});

authRouter.post("/auth/logout", (req, res) => {
  const user = resolveSessionUser(req);
  if (user) {
    logAudit({
      userId: user.id,
      action: "logout",
      entityType: "auth",
      entityId: user.id,
      details: { username: user.username },
    });
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get("/auth/me", requireAuth, (req, res) => {
  const actor = currentUser(req);
  const user = loadUser(actor.id);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Please sign in to continue.");
  res.json(publicUser(user));
});

authRouter.post("/auth/change-password", requireAuth, (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(changePasswordInputSchema, req.body);
  const user = loadUser(actor.id);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Please sign in to continue.");

  if (!verifyPassword(input.currentPassword, user.passwordHash)) {
    throw badRequest("Current password is incorrect.", "currentPassword");
  }

  const nowIso = new Date().toISOString();
  const passwordHash = hashPassword(input.newPassword);
  db.update(users)
    .set({ passwordHash, updatedAt: nowIso })
    .where(eq(users.id, user.id))
    .run();

  const updated = { ...user, passwordHash, updatedAt: nowIso };
  setSessionCookie(res, createSessionToken(user.id, passwordHash));
  logAudit({
    userId: user.id,
    action: "user.password_change",
    entityType: "user",
    entityId: user.id,
    details: { username: user.username },
  });
  res.json(publicUser(updated));
});
