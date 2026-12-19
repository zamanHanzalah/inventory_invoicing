import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { runMigrations, dropObsoleteColumns } from "./migrations";
import {
  backfillInventoryShipmentIds,
  ensureMissingInvoices,
  seedAdminUser,
  seedIfEmpty,
} from "./seed";

export const DB_PATH = path.resolve(process.cwd(), "database.sqlite");

/**
 * SQLite cannot reshape a table in place, and the app's schema is applied as
 * one `CREATE TABLE IF NOT EXISTS` payload, so a database created by an older
 * build keeps obsolete columns (e.g. `phone_models.shipment_id`/`unit_price`,
 * `orders.customer_name`/`customer_contact`) and misses current ones. Booting
 * against such a file fails on the first insert (missing NOT NULL column).
 *
 * `cleanupLegacySchema` repairs the database in place before the migrations
 * run: it rebuilds every table that doesn't match the current schema (copying
 * the rows that still fit), then drops the obsolete columns. Running it again
 * on a healthy database is a no-op. The original file is kept as a timestamped
 * backup next to it (`database.sqlite.pre-cleanup.<ts>`) once, before the first
 * repair, so nothing is lost.
 */
const CURRENT_TABLES = [
  "suppliers",
  "customers",
  "users",
  "shipments",
  "phone_models",
  "shipment_phone_models",
  "orders",
  "invoices",
  "inventory_items",
  "order_items",
  "audit_logs",
] as const;

/** Columns the current schema requires on each table (plus legacy ones to drop). */
const CURRENT_COLUMNS: Record<string, string[]> = {
  suppliers: ["id", "name", "contact_person", "phone", "email", "address", "notes", "created_at", "updated_at"],
  customers: ["id", "name", "contact_person", "phone", "email", "address", "notes", "created_at", "updated_at"],
  users: ["id", "username", "password_hash", "role", "is_active", "must_change_password", "created_at", "updated_at"],
  shipments: ["id", "shipment_date", "supplier_id", "notes", "status"],
  phone_models: ["id", "model_name", "created_at"],
  shipment_phone_models: ["id", "shipment_id", "phone_model_id", "cost", "created_at"],
  orders: ["id", "order_number", "customer_id", "created_at", "packed_at", "status"],
  invoices: ["id", "order_id", "invoice_number", "total_units", "grand_total", "created_at", "created_by"],
  inventory_items: [
    "id", "phone_model_id", "imei", "status", "received_at", "sold_at", "cost", "shipment_id", "order_id",
  ],
  order_items: ["id", "order_id", "phone_model_id", "quantity", "unit_price"],
  audit_logs: ["id", "user_id", "action", "entity_type", "entity_id", "details", "created_at"],
};

function tableColumns(connection: Database.Database, table: string): string[] {
  const rows = connection.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return rows.map((row) => row.name);
}

/**
 * Columns added after the first release that can be applied with a plain
 * `ALTER TABLE ADD COLUMN` on an existing database (no table rebuild needed).
 * They must be added before `needsCleanup` runs, otherwise the column check
 * would report the table as drifted and rebuild it from a template that no
 * longer matches.
 */
const ADDED_COLUMNS: Array<{ table: string; column: string; ddl: string }> = [
  {
    table: "users",
    column: "must_change_password",
    ddl: "ALTER TABLE users ADD COLUMN must_change_password integer DEFAULT 0 NOT NULL",
  },
];

function ensureAddedColumns(connection: Database.Database): void {
  for (const added of ADDED_COLUMNS) {
    const columns = tableColumns(connection, added.table);
    if (columns.length === 0) continue; // table not created yet
    if (columns.includes(added.column)) continue;
    try {
      connection.exec(added.ddl);
    } catch (error) {
      console.warn(`[db] could not add ${added.table}.${added.column}:`, error);
    }
  }
}

function needsCleanup(connection: Database.Database): boolean {
  for (const table of CURRENT_TABLES) {
    const columns = tableColumns(connection, table);
    if (columns.length === 0) return true;
    if (!CURRENT_COLUMNS[table].every((column) => columns.includes(column))) return true;
  }
  return false;
}

function backupDatabaseOnce(): void {
  const backup = `${DB_PATH}.pre-cleanup.${Date.now()}`;
  try {
    if (fs.existsSync(DB_PATH)) fs.copyFileSync(DB_PATH, backup);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(`${DB_PATH}${suffix}`)) fs.copyFileSync(`${DB_PATH}${suffix}`, `${backup}${suffix}`);
    }
    console.log(`[db] saved pre-cleanup backup as ${path.basename(backup)}`);
  } catch (error) {
    console.error("[db] could not create a pre-cleanup backup:", error);
  }
}

/**
 * Rebuilds tables that don't match the current schema. SQLite's 12-step
 * `ALTER TABLE` procedure: create the new table under a temporary name, copy
 * over the columns that still exist, drop the old table, rename. Foreign keys
 * are turned off around the copy so parent rebuilds don't cascade.
 * Must run inside a transaction.
 */
function rebuildTable(
  connection: Database.Database,
  table: string,
  createSql: string,
  targetName: string,
  currentColumns: string[],
  sourceColumns: string[],
): void {
  const selectColumns = currentColumns.filter((column) => sourceColumns.includes(column));
  // Columns that came from the source but no longer exist in the current
  // schema are simply dropped by the copy.
  const copyList = selectColumns.join(", ");
  if (copyList.length === 0) throw new Error(`cannot rebuild ${table}: no shared columns`);

  connection.exec(`CREATE TABLE ${targetName} (${createSql});`);
  connection.exec(
    `INSERT INTO ${targetName} (${copyList}) SELECT ${copyList} FROM ${table};`,
  );
  connection.exec(`DROP TABLE ${table};`);
  connection.exec(`ALTER TABLE ${targetName} RENAME TO ${table};`);
}

/** Rebuild the tables that drifted; drops the obsolete columns. Runs once. */
function cleanLegacySchema(): boolean {
  const connection = sqlite;
  ensureAddedColumns(connection);
  const hasAnyTable =
    (connection.prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?",
    ).get("phone_models") as { present?: number } | undefined)?.present ?? 0;
  if (!hasAnyTable) return false; // fresh database — migrations create everything
  if (!needsCleanup(connection)) {
    dropObsoleteColumns(connection);
    return true;
  }

  backupDatabaseOnce();
  console.log("[db] repairing tables with an outdated schema…");

  // Table creation SQL lives in migrations.ts; we need the exact `CREATE TABLE`
  // definitions. That module exposes the DDL only, so create each missing
  // table by running the migrations first on a scratch database and reading
  // back its `sql` from sqlite_master.
  const scratch = new Database(":memory:");
  runMigrations(scratch);
  const createStatements = new Map<string, string>();
  for (const table of CURRENT_TABLES) {
    const row = scratch
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql?: string } | undefined;
    if (row?.sql) createStatements.set(table, row.sql.replace(/^CREATE TABLE\s+`?(\w+)`?/i, ""));
  }
  scratch.close();

  connection.pragma("foreign_keys = OFF");
  const tx = connection.transaction(() => {
    for (const table of CURRENT_TABLES) {
      const columns = tableColumns(connection, table);
      if (columns.length === 0) continue; // will be created by migrations
      const current = CURRENT_COLUMNS[table];
      const missing = current.filter((column) => !columns.includes(column));
      if (missing.length === 0) continue;
      const createSql = createStatements.get(table);
      if (!createSql) throw new Error(`no CREATE TABLE statement for ${table}`);
      rebuildTable(connection, table, createSql, `${table}__new`, current, columns);
    }
  });
  tx();
  connection.pragma("foreign_keys = ON");

  // Recreate indexes + triggers for the rebuilt tables, then drop stale columns.
  runMigrations(connection);
  dropObsoleteColumns(connection);
  console.log("[db] outdated tables repaired.");
  return true;
}

export let sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 10000");

export let db = drizzle(sqlite, { schema });

try {
  cleanLegacySchema();
} catch (error) {
  console.error("[db] schema cleanup failed:", error);
}

let ready: Promise<void> | null = null;

/**
 * Applies the idempotent SQLite schema, then runs the small idempotent
 * backfills and seeds on a brand new database. Safe to call repeatedly.
 */
export function ensureDatabase(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      runMigrations(sqlite);
      await backfillInventoryShipmentIds(db);
      await seedAdminUser(db);
      await ensureMissingInvoices(db);
      await seedIfEmpty(db);
    })().catch((error) => {
      // Forget the failure so the next call can retry after the cause is fixed.
      ready = null;
      throw error;
    });
  }
  return ready;
}

export type Db = typeof db;
