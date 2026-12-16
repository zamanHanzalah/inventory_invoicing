import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { auditLogs, users } from "../../db/schema";
import { currentUser, requireAuth, requireManager } from "../middleware/auth";
import {
  combine,
  dateRangeFilter,
  firstString,
  offsetOf,
  paged,
  parseListQuery,
  positiveIntParam,
  resolveSort,
  textMatch,
} from "../query";

export const auditLogsRouter = Router();

/**
 * Fields in an audit `details` blob that carry sensitive data: full IMEI
 * arrays/values and counterparty (customer/supplier) names. Managers get the
 * audit trail but not this bulk identifier data — the full detail stays
 * admin-only. Redaction is applied to the response, never the stored row
 * (audit logs are append-only).
 */
const SENSITIVE_DETAIL_KEYS = new Set([
  "imeis",
  "imei",
  "supplierName",
  "customerName",
  "customerContactPerson",
  "customerPhone",
  "customerEmail",
  "supplierContactPerson",
  "supplierPhone",
  "supplierEmail",
]);

/** Replaces sensitive values with a redacted marker for non-admin callers. */
function redactDetails(details: string | null): string | null {
  if (!details) return details;
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    // Non-JSON details can't be selectively redacted — withhold the blob.
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return details;
  }
  const source = parsed as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (SENSITIVE_DETAIL_KEYS.has(key)) {
      if (key === "imeis" || key === "imei") {
        // Keep the count visible, drop the identifiers.
        out[key] = Array.isArray(value)
          ? value.map(() => "[redacted]")
          : "[redacted]";
      } else {
        out[key] = "[redacted]";
      }
      continue;
    }
    out[key] = value;
  }
  return JSON.stringify(out);
}

// Audit logs are visible only to admin and manager — read-only, never editable.
auditLogsRouter.get(
  "/audit-logs",
  requireAuth,
  requireManager,
  (req, res) => {
    const actor = currentUser(req);
    const isAdmin = actor.role === "admin";
    const list = parseListQuery(req);
    const action = firstString(req.query.action).trim();
    const entityType = firstString(req.query.entityType).trim();
    const username = firstString(req.query.username).trim();
    const userId = positiveIntParam(req.query.userId);
    const shipmentId = positiveIntParam(req.query.shipmentId);

    // The shipment filter only scans rows whose details could carry a
    // shipmentId (the intake rows), never the whole audit log.
    const shipmentFilter = shipmentId
      ? sql`(
          (${auditLogs.entityType} = 'shipment' AND ${auditLogs.entityId} = ${String(shipmentId)})
          OR (
            ${auditLogs.action} = 'inventory.intake'
            AND json_valid(${auditLogs.details})
            AND CAST(json_extract(${auditLogs.details}, '$.shipmentId') AS INTEGER) = ${shipmentId}
          )
        )`
      : undefined;

    const filters = combine([
      textMatch(list.q, [
        auditLogs.action,
        auditLogs.entityType,
        auditLogs.entityId,
        auditLogs.details,
        users.username,
      ]),
      username ? textMatch(username, [users.username]) : undefined,
      action ? eq(auditLogs.action, action) : undefined,
      entityType ? eq(auditLogs.entityType, entityType) : undefined,
      userId ? eq(auditLogs.userId, userId) : undefined,
      shipmentFilter,
      dateRangeFilter(auditLogs.createdAt, list),
    ]);

    const sort = resolveSort(
      {
        createdAt: auditLogs.createdAt,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        id: auditLogs.id,
      },
      req,
      "createdAt",
      "desc",
    );

    const totalRow = db
      .select({ count: sql<number>`count(*)` })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(filters)
      .get();

    const items = db
      .select({
        id: auditLogs.id,
        userId: auditLogs.userId,
        username: users.username,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(filters)
      .orderBy(sort.dir === "asc" ? asc(sort.column) : desc(sort.column), desc(auditLogs.id))
      .limit(list.pageSize)
      .offset(offsetOf(list))
      .all();

    // Managers get the audit trail with IMEIs and counterparty PII redacted;
    // admins see the full detail blob.
    const mapped = isAdmin
      ? items
      : items.map((row) => ({ ...row, details: redactDetails(row.details) }));

    res.json(paged(mapped, Number(totalRow?.count ?? 0), list));
  },
);
