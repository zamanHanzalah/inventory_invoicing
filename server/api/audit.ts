import type { Request } from "express";
import { db } from "../db/client";
import { auditLogs } from "../db/schema";

export type AuthedUser = {
  id: number;
  username: string;
  role: "admin" | "manager" | "employee";
};

export type AuditInput = {
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: unknown;
};

/** Append-only audit trail writer. Never breaks the calling request. */
export function logAudit(input: AuditInput): void {
  try {
    db.insert(auditLogs)
      .values({
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId:
          input.entityId === undefined || input.entityId === null
            ? null
            : String(input.entityId),
        details:
          input.details === undefined ? null : JSON.stringify(input.details),
        createdAt: new Date().toISOString(),
      })
      .run();
  } catch (error) {
    console.error("[audit] failed to write audit log:", error);
  }
}

export function logAuditForRequest(
  req: Request,
  input: Omit<AuditInput, "userId">,
): void {
  const user = (req as Request & { user?: AuthedUser }).user;
  logAudit({ ...input, userId: user?.id ?? null });
}

/**
 * Records an unauthorized access attempt (403). Used by role guards and by
 * route-level checks such as an employee requesting a completed shipment.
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
  // Store only the normalized route path — never the query string, which can
  // carry user-controlled values into the searchable audit trail.
  const routePath = req.path || "/";
  logAudit({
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
