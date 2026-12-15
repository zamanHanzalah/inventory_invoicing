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
