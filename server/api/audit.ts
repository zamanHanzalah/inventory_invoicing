import type { Request } from "express";
import { db } from "../db/client";
import { auditLogs } from "../db/schema";

export type AuthedUser = {
  id: number;
  username: string;
  role: "admin" | "manager" | "employee";
  /** The account must rotate its password before using the app. */
  mustChangePassword: boolean;
  /** Session issue time (unix seconds) — used to require a fresh sign-in for destructive actions. */
  issuedAt: number;
};

export type AuditInput = {
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: unknown;
};

/**
 * Append-only audit trail writer. Never breaks the calling request.
 * Fire-and-forget: callers may `void logAudit(...)`; failures are logged only.
 */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId:
        input.entityId === undefined || input.entityId === null
          ? null
          : String(input.entityId),
      details: input.details === undefined ? null : JSON.stringify(input.details),
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[audit] failed to write audit log:", error);
  }
}

export function logAuditForRequest(
  req: Request,
  input: Omit<AuditInput, "userId">,
): void {
  const user = (req as Request & { user?: AuthedUser }).user;
  void logAudit({ ...input, userId: user?.id ?? null });
}

/**
 * Records an unauthorized access attempt (403).
 */
export function logPermissionDenied(
  req: Request,
  options: {
    entityType?: string;
    entityId?: string | number | null;
    details?: Record<string, unknown>;
  } = {},
): void {
  const user = (req as Request & { user?: AuthedUser }).user;
  const routePath = req.path || "/";
  void logAudit({
    userId: user?.id ?? null,
    action: "permission_denied",
    entityType: options.entityType ?? "endpoint",
    entityId: options.entityId === undefined ? null : options.entityId,
    details: {
      method: req.method,
      path: routePath,
      role: user?.role ?? null,
      ...(options.details ?? {}),
    },
  });
}
