import { and, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Request } from "express";
import { MAX_SEARCH_QUERY_LENGTH } from "../../src/lib/validation";

export type ListQuery = {
  q: string;
  dateFrom: string | null;
  dateTo: string | null;
  page: number;
  pageSize: number;
};

export function firstString(value: unknown): string {
  if (Array.isArray(value)) return firstString(value[0]);
  if (typeof value === "string") return value;
  // JSON request bodies carry ids as numbers (query params arrive as strings).
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Common list params: q, dateFrom, dateTo, page, pageSize (+ sort helpers below). */
export function parseListQuery(req: Request): ListQuery {
  const query = req.query as Record<string, unknown>;
  const q = firstString(query.q).trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  const dateFromRaw = firstString(query.dateFrom).trim();
  const dateToRaw = firstString(query.dateTo).trim();
  const page = Math.max(1, Math.floor(Number(firstString(query.page)) || 1));
  const pageSizeRaw = Math.floor(Number(firstString(query.pageSize)) || 25);
  const pageSize = Math.min(100, Math.max(5, pageSizeRaw));

  return {
    q,
    dateFrom: DATE_RE.test(dateFromRaw) ? dateFromRaw : null,
    dateTo: DATE_RE.test(dateToRaw) ? dateToRaw : null,
    page,
    pageSize,
  };
}

export function offsetOf(list: { page: number; pageSize: number }): number {
  return (list.page - 1) * list.pageSize;
}

export function positiveIntParam(value: unknown): number | null {
  const raw = firstString(value).trim();
  if (!raw) return null;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

export function paged<T>(
  items: T[],
  total: number,
  list: { page: number; pageSize: number },
) {
  return { items, total, page: list.page, pageSize: list.pageSize };
}

/** Sort whitelist resolver — sortBy must be one of the map keys. */
export function resolveSort<T>(
  columns: Record<string, T>,
  req: Request,
  defaultKey: string,
  defaultDir: "asc" | "desc" = "desc",
): { column: T; key: string; dir: "asc" | "desc" } {
  const query = req.query as Record<string, unknown>;
  const rawKey = firstString(query.sortBy);
  const key =
    rawKey && Object.prototype.hasOwnProperty.call(columns, rawKey)
      ? rawKey
      : defaultKey;
  const rawDir = firstString(query.sortDir).toLowerCase();
  const dir: "asc" | "desc" =
    rawDir === "asc" || rawDir === "desc" ? rawDir : defaultDir;
  return { column: columns[key], key, dir };
}

/** Case-insensitive substring match across the given columns (escaped LIKE). */
export function textMatch(
  q: string,
  columns: Array<SQL | AnyColumn>,
): SQL | undefined {
  if (!q) return undefined;
  // MySQL treats a backslash in a LIKE pattern as an escape already; the
  // explicit ESCAPE clause is only accepted as a single plain character.
  const pattern = `%${q.toLowerCase()}%`;
  const parts = columns.map(
    (column) => sql`lower(coalesce(${column}, '')) LIKE ${pattern}`,
  );
  return parts.length === 1 ? parts[0] : or(...parts);
}

/** Returns the day after a YYYY-MM-DD date string (UTC-safe). */
export function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Inclusive date-range filter on a date or ISO-datetime text column.
 * `column >= dateFrom` and `column < dayAfter(dateTo)`.
 */
export function dateRangeFilter(
  column: SQL | AnyColumn,
  list: { dateFrom: string | null; dateTo: string | null },
): SQL | undefined {
  const parts: SQL[] = [];
  if (list.dateFrom) parts.push(sql`${column} >= ${list.dateFrom}`);
  if (list.dateTo) parts.push(sql`${column} < ${nextDay(list.dateTo)}`);
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : and(...parts);
}

export function combine(filters: Array<SQL | undefined>): SQL | undefined {
  const active = filters.filter((entry): entry is SQL => Boolean(entry));
  if (active.length === 0) return undefined;
  return active.length === 1 ? active[0] : and(...active);
}
