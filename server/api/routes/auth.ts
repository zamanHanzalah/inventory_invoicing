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
  isSecureRequest,
  setSessionCookie,
} from "../../auth/session";
import {
  currentUser,
  requireAuth,
  resolveSessionUser,
} from "../middleware/auth";

export const authRouter = Router();

/** Per-account lockout: a single account is locked regardless of source IP. */
const MAX_ATTEMPTS = 5;
/**
 * Per-IP backstop: much looser than the account limit so a shared office IP
 * (or a device behind one NAT) is never locked out by a few bad passwords,
 * while password spraying across many usernames is still throttled.
 */
const MAX_IP_ATTEMPTS = 20;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_KEYS = 10_000;

type Attempt = { count: number; resetAt: number };
/**
 * Failure counters keyed separately by username and by source IP, so a single
 * account is locked out regardless of how many IPs an attacker rotates, and a
 * single IP cannot be used to spray many usernames.
 */
const attempts = new Map<string, Attempt>();
const lastPruneAt = { value: 0 };

function pruneExpired(nowMs: number, force = false): void {
  if (!force && nowMs - lastPruneAt.value < 60_000 && attempts.size < MAX_TRACKED_KEYS) {
    return;
  }
  lastPruneAt.value = nowMs;
  for (const [key, entry] of attempts) {
    if (entry.resetAt <= nowMs) attempts.delete(key);
  }
  // Hard cap so the map can never grow without bound.
  while (attempts.size > MAX_TRACKED_KEYS) {
    const oldest = attempts.keys().next();
    if (oldest.done) break;
    attempts.delete(oldest.value);
  }
}

function isLimited(key: string, limit: number, nowMs: number): boolean {
  const entry = attempts.get(key);
  return Boolean(entry && entry.resetAt > nowMs && entry.count >= limit);
}

function recordFailure(key: string, nowMs: number): void {
  const entry = attempts.get(key);
  const fresh = !entry || entry.resetAt <= nowMs;
  attempts.set(key, {
    count: fresh ? 1 : entry.count + 1,
    resetAt: fresh ? nowMs + WINDOW_MS : entry.resetAt,
  });
  pruneExpired(nowMs);
}

// Used to keep response timing similar when the username does not exist.
const DUMMY_HASH = hashPassword("ledger-timing-dummy-password");

function publicUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isActive: user.isActive,
    // A fresh install no longer seeds a well-known password (see server/db/seed.ts),
    // so there is no lingering "default credential" state to flag.
    usesDefaultPassword: false,
  };
}

function loadUser(id: number): User | undefined {
  return db.select().from(users).where(eq(users.id, id)).get();
}

authRouter.post("/auth/login", (req, res) => {
  const input = parseBody(loginInputSchema, req.body);
  const username = input.username.trim();
  const ip = req.ip ?? "unknown";
  const userKey = `user:${username.toLowerCase()}`;
  const ipKey = `ip:${ip}`;
  const nowMs = Date.now();

  pruneExpired(nowMs);

  if (isLimited(userKey, MAX_ATTEMPTS, nowMs) || isLimited(ipKey, MAX_IP_ATTEMPTS, nowMs)) {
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
    recordFailure(userKey, nowMs);
    recordFailure(ipKey, nowMs);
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

  attempts.delete(userKey);
  // The per-IP bucket is shared across every account behind one NAT/office IP.
  // Never clear it here: otherwise any single successful login (including an
  // attacker's own low-privilege account) would wipe the IP-wide failure
  // count and re-open password spraying. It expires on its own window instead.
  setSessionCookie(
    res,
    createSessionToken(user.id, user.passwordHash),
    isSecureRequest(req),
    req,
  );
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
  clearSessionCookie(res, isSecureRequest(req), req);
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
  setSessionCookie(
    res,
    createSessionToken(user.id, passwordHash),
    isSecureRequest(req),
    req,
  );
  logAudit({
    userId: user.id,
    action: "user.password_change",
    entityType: "user",
    entityId: user.id,
    details: { username: user.username },
  });
  res.json(publicUser(updated));
});
