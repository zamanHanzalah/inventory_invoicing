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

  return {
    id: user.id,
    username: user.username,
    role: user.role as AuthedUser["role"],
  };
}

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
