import { Router } from "express";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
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
  requireSession,
  resolveSessionUser,
  tempPasswordExpired,
} from "../middleware/auth";

export const authRouter = Router();

/**
 * Per-account lockout: a single account is locked regardless of source IP.
 * Keys are hashed and capped so an attacker cannot grow the map without bound
 * by spraying arbitrary usernames.
 */
const MAX_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 20;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_KEYS = 10_000;

/**
 * Backoff after a username has exhausted its attempts: the next allowed try
 * is pushed out each time another failure arrives, so a persistent guesser
 * faces an ever-longer wait instead of a clean 15-minute window.
 */
const LOCKOUT_PENALTY_MS = 15 * 60 * 1000;

type Attempt = { count: number; resetAt: number };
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

function recordFailure(key: string, nowMs: number, limit: number): void {
  const entry = attempts.get(key);
  const fresh = !entry || entry.resetAt <= nowMs;
  const nextCount = fresh ? 1 : entry.count + 1;
  // Once the limit is reached the window is extended on every further failure,
  // so an attacker cannot sit at "one attempt away" by waiting out the window.
  let resetAt = fresh ? nowMs + WINDOW_MS : entry.resetAt;
  if (nextCount > limit) resetAt = nowMs + LOCKOUT_PENALTY_MS;
  attempts.set(key, { count: nextCount, resetAt });
  pruneExpired(nowMs);
}

/**
 * Usernames are hashed before they become map keys. This bounds the key size
 * (an arbitrary 4KB "username" cannot be stored verbatim), stops the map from
 * being grown with per-attacker-chosen strings, and means the in-memory state
 * never holds the plaintext account identifier.
 */
function usernameKey(rawUsername: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(rawUsername.trim().toLowerCase())
    .digest("hex");
  return `user:${digest}`;
}

function ipKeyOf(ip: string): string {
  return `ip:${ip}`;
}

// Used to keep response timing similar when the username does not exist.
const DUMMY_HASH = hashPassword("ledger-timing-dummy-password");

function publicUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    isActive: user.isActive,
    usesDefaultPassword: Boolean(user.mustChangePassword),
  };
}

async function loadUser(id: number): Promise<User | undefined> {
  const rows = await db.select().from(users).where(eq(users.id, id));
  return rows[0];
}

authRouter.post("/auth/login", async (req, res) => {
  const input = parseBody(loginInputSchema, req.body);
  const username = input.username.trim();
  const ip = req.ip ?? "unknown";
  const userKey = usernameKey(username);
  const ipKey = ipKeyOf(ip);
  const nowMs = Date.now();

  pruneExpired(nowMs);

  if (isLimited(userKey, MAX_ATTEMPTS, nowMs) || isLimited(ipKey, MAX_IP_ATTEMPTS, nowMs)) {
    void logAudit({
      action: "login_rate_limited",
      entityType: "auth",
      entityId: null,
      details: { username: null, ip },
    });
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many failed sign-in attempts. Please try again in a few minutes.",
    );
  }

  const user = (await db.select().from(users).where(eq(users.username, username)))[0];
  const passwordOk = verifyPassword(
    input.password,
    user ? user.passwordHash : DUMMY_HASH,
  );

  // A temporary password set by someone else expires, so a leaked or forgotten
  // one cannot be used indefinitely. The account must sign in within the
  // window and choose its own password.
  const tempExpired = Boolean(user) && tempPasswordExpired(user as User, Math.floor(nowMs / 1000));

  if (!user || !passwordOk || !user.isActive || tempExpired) {
    recordFailure(userKey, nowMs, MAX_ATTEMPTS);
    recordFailure(ipKey, nowMs, MAX_IP_ATTEMPTS);
    // The audit reason is recorded for operators, never surfaced to the caller
    // — the response is identical for unknown user, wrong password and
    // inactive account, so the login endpoint cannot be used to enumerate
    // usernames.
    void logAudit({
      userId: user?.id ?? null,
      action: "login_failed",
      entityType: "auth",
      entityId: user ? String(user.id) : null,
      details: {
        username: null,
        ip,
        reason: !user
          ? "unknown_user"
          : !passwordOk
            ? "bad_password"
            : !user.isActive
              ? "inactive"
              : "temporary_password_expired",
      },
    });
    throw new AppError(401, "INVALID_CREDENTIALS", MESSAGES.invalidCredentials);
  }

  attempts.delete(userKey);
  setSessionCookie(
    res,
    createSessionToken(user.id, user.passwordHash),
    isSecureRequest(req),
    req,
  );
  void logAudit({
    userId: user.id,
    action: "login",
    entityType: "auth",
    entityId: user.id,
    details: { username: user.username },
  });
  res.json(publicUser(user));
});

authRouter.post("/auth/logout", async (req, res) => {
  const user = await resolveSessionUser(req);
  if (user) {
    void logAudit({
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

// requireSession (not requireAuth) so an account that still owes a password
// change can read its own profile and see the pending flag.
authRouter.get("/auth/me", requireSession, async (req, res) => {
  const actor = currentUser(req);
  const user = await loadUser(actor.id);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Please sign in to continue.");
  res.json(publicUser(user));
});

authRouter.post("/auth/change-password", requireSession, async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(changePasswordInputSchema, req.body);
  const user = await loadUser(actor.id);
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Please sign in to continue.");

  if (!verifyPassword(input.currentPassword, user.passwordHash)) {
    throw badRequest("Current password is incorrect.", "currentPassword");
  }

  // The one-time password must actually be replaced — re-typing the same
  // string would clear the rotation flag without changing the credential.
  if (verifyPassword(input.newPassword, user.passwordHash)) {
    throw badRequest(
      "Choose a password that is different from your current one.",
      "newPassword",
    );
  }

  const nowIso = new Date().toISOString();
  const passwordHash = hashPassword(input.newPassword);
  await db
    .update(users)
    .set({ passwordHash, mustChangePassword: false, updatedAt: nowIso })
    .where(eq(users.id, user.id));

  const updated = {
    ...user,
    passwordHash,
    mustChangePassword: false,
    updatedAt: nowIso,
  };
  setSessionCookie(
    res,
    createSessionToken(user.id, passwordHash),
    isSecureRequest(req),
    req,
  );
  void logAudit({
    userId: user.id,
    action: "user.password_change",
    entityType: "user",
    entityId: user.id,
    details: { username: user.username },
  });
  res.json(publicUser(updated));
});
