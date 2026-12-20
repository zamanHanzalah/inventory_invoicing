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
 * Keys whose values always carry counterparty PII, regardless of the action.
 * Audit rows are written by many call sites, so the key set is matched
 * case-insensitively on a substring basis ("name", "previousName",
 * "modelName", "phoneModelName", ...) rather than by an exact allowlist.
 */
const PII_KEY_PATTERN =
  /(name|imei|email|phone|contact|address|username|password|secret|token|customer|supplier|notes?$)/i;

/** Any 15-digit run is an IMEI and is redacted wherever it appears. */
const IMEI_EMBEDDED_PATTERN = /[0-9]{15}/;

function redactEntry(key: string, value: unknown): unknown {
  // A key that can carry PII is always scrubbed, keeping only the key itself
  // so the shape of the audit entry stays readable.
  if (PII_KEY_PATTERN.test(key)) {
    if (Array.isArray(value)) return value.map(() => "[redacted]");
    return "[redacted]";
  }
  if (typeof value === "string" && IMEI_EMBEDDED_PATTERN.test(value)) {
    return "[redacted]";
  }
  return redactValue(value);
}

/**
 * Recursively replaces PII values with a redacted marker for non-admin callers.
 * Redaction is applied by key sensitivity *and* by value shape (15-digit IMEI
 * runs), so an audit action that logs a name under a new key still cannot leak.
 */
function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry));
  if (typeof value === "string") {
    return IMEI_EMBEDDED_PATTERN.test(value) ? "[redacted]" : value;
  }
  if (!value || typeof value !== "object") return value;

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = redactEntry(key, redactValue(entry));
  }
  return out;
}

function redactDetails(details: string | null): string | null {
  if (!details) return details;
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return null;
  }
  return JSON.stringify(redactValue(parsed));
}

// Audit logs are visible only to admin and manager — read-only, never editable.
auditLogsRouter.get(
  "/audit-logs",
  requireAuth,
  requireManager,
  async (req, res) => {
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
            AND ${auditLogs.details} LIKE '%"shipmentId"%'
            AND CAST(JSON_UNQUOTE(JSON_EXTRACT(${auditLogs.details}, '$.shipmentId')) AS SIGNED) = ${shipmentId}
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

    const totalRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(filters);
    const totalRow = totalRows[0];

    const items = await db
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
      .offset(offsetOf(list));

    const mapped = isAdmin
      ? items
      : items.map((row) => ({ ...row, details: redactDetails(row.details) }));

    res.json(paged(mapped, Number(totalRow?.count ?? 0), list));
  },
);
