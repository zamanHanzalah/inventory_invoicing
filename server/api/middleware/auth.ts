import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../db/client";
import { users } from "../../db/schema";
import {
  SESSION_COOKIE,
  passwordFingerprint,
  readCookie,
  verifySessionToken,
} from "../../auth/session";
import { AppError } from "../errors";
import { logPermissionDenied, type AuthedUser } from "../audit";

export type AuthedRequest = Request & { user?: AuthedUser };
export function getActor(req: Request): AuthedUser | undefined {
  return (req as AuthedRequest).user;
}

/** Use inside routes mounted behind requireAuth. */
export function currentUser(req: Request): AuthedUser {
  const user = (req as AuthedRequest).user;
  if (!user) {
    throw new AppError(401, "UNAUTHENTICATED", "Please sign in to continue.");
  }
  return user;
}

/**
 * A password set by someone else (the seeded one-time admin password, or an
 * admin/manager reset) has a limited life: the account must sign in and choose
 * its own password within this window, otherwise the temporary password stops
 * working and an admin has to reset it again.
 */
const TEMP_PASSWORD_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * When the current password hash was last written. `updated_at` is bumped by
 * every account change, so this is the upper bound on the password's age — an
 * older bound is taken when the session itself was issued after it (which
 * means the session was created from a password set since the last update).
 */
function passwordSetAt(user: { updatedAt: string }, issuedAtSeconds: number): number {
  const updated = new Date(user.updatedAt).getTime();
  const updatedAt = Number.isNaN(updated) ? 0 : updated;
  return Math.min(updatedAt, issuedAtSeconds * 1000);
}

export function tempPasswordExpired(
  user: { updatedAt: string; mustChangePassword: boolean },
  issuedAtSeconds: number,
): boolean {
  if (!user.mustChangePassword) return false;
  return Date.now() - passwordSetAt(user, issuedAtSeconds) > TEMP_PASSWORD_TTL_MS;
}

/**
 * Verifies the signed session cookie and reloads the user from the database.
 * The role always comes from the DB row — never from the cookie or client.
 */
export async function resolveSessionUser(req: Request): Promise<AuthedUser | null> {
  const token = readCookie(req, SESSION_COOKIE);
  const payload = verifySessionToken(token);
  if (!payload) return null;

  const rows = await db.select().from(users).where(eq(users.id, payload.uid));
  const user = rows[0];
  if (!user) return null;
  if (!user.isActive) return null;
  if (passwordFingerprint(user.passwordHash) !== payload.pwv) return null;

  // A stale temporary password is not a usable credential any more.
  if (tempPasswordExpired(user, payload.iat)) return null;

  return {
    id: user.id,
    username: user.username,
    role: user.role as AuthedUser["role"],
    mustChangePassword: Boolean(user.mustChangePassword),
    issuedAt: payload.iat,
  };
}

/**
 * An account that still holds a password someone else set (the seeded one-time
 * admin password, or an admin/manager reset) may only call the auth endpoints
 * needed to rotate it. Everything else is refused until it changes.
 */
function passwordRotationRequired(user: AuthedUser): boolean {
  return user.mustChangePassword;
}

/**
 * Auth guard for every non-auth route. A session that owes a password change
 * gets 403 PASSWORD_CHANGE_REQUIRED and can only reach /auth/*.
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const user = await resolveSessionUser(req);
  if (!user) {
    next(new AppError(401, "UNAUTHENTICATED", "Please sign in to continue."));
    return;
  }
  if (passwordRotationRequired(user)) {
    next(
      new AppError(
        403,
        "PASSWORD_CHANGE_REQUIRED",
        "Choose a new password before continuing.",
      ),
    );
    return;
  }
  (req as AuthedRequest).user = user;
  next();
}

/**
 * Minimal guard for the auth routes: a signed-in user is attached to the
 * request even when a password change is still pending, so /auth/me and
 * /auth/change-password work.
 */
export async function requireSession(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const user = await resolveSessionUser(req);
  if (!user) {
    next(new AppError(401, "UNAUTHENTICATED", "Please sign in to continue."));
    return;
  }
  (req as AuthedRequest).user = user;
  next();
}

/** Must run after requireAuth. Returns 403 (and audits the denial) on mismatch. */
export function requireRole(...roles: Array<AuthedUser["role"]>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as AuthedRequest).user;
    if (!user) {
      next(new AppError(401, "UNAUTHENTICATED", "Please sign in to continue."));
      return;
    }
    if (!roles.includes(user.role)) {
      logPermissionDenied(req, {
        details: {
          requiredRoles: roles,
          actualRole: user.role,
        },
      });
      next(
        new AppError(
          403,
          "FORBIDDEN",
          "You don't have permission to perform this action.",
        ),
      );
      return;
    }
    next();
  };
}

export const requireManager = requireRole("admin", "manager");
export const requireAdmin = requireRole("admin");
