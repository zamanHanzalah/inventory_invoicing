import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { runMigrations } from "./migrations";
import {
  backfillInventoryShipmentIds,
  ensureMissingInvoices,
  seedAdminUser,
  seedIfEmpty,
} from "./seed";

export const DB_PATH = path.resolve(process.cwd(), "database.sqlite");

export const sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 10000");

export const db = drizzle(sqlite, { schema });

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
