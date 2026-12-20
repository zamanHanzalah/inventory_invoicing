import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema";
import { runMigrations, type SqlClient } from "./migrations";
import { ensureMissingInvoices, seedAdminUser, seedIfEmpty } from "./seed";
import { ensureAutomaticBackup } from "../api/backups";

/**
 * Shared MySQL connection pool. Credentials come from the server environment
 * only (`.env` in development, the Web App environment panel on Hostinger) —
 * there is no local file fallback.
 */
function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(
      `[db] Missing required environment variable ${name}. ` +
        "Set DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME before starting the app.",
    );
  }
  return value.trim();
}

function sslOption(): { rejectUnauthorized: boolean } | undefined {
  const raw = (process.env.DB_SSL ?? "").trim().toLowerCase();
  if (raw === "true" || raw === "1" || raw === "yes") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

function connectionLimit(): number {
  const parsed = Number(process.env.DB_CONNECTION_LIMIT ?? 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 10;
  return Math.floor(parsed);
}

export const pool = mysql.createPool({
  host: requiredEnv("DB_HOST"),
  port: Number(process.env.DB_PORT ?? 3306) || 3306,
  user: requiredEnv("DB_USER"),
  password: process.env.DB_PASSWORD ?? "",
  database: requiredEnv("DB_NAME"),
  waitForConnections: true,
  connectionLimit: connectionLimit(),
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  decimalNumbers: true,
  charset: "utf8mb4",
  multipleStatements: false,
  namedPlaceholders: false,
  ssl: sslOption(),
});

/**
 * The pool doubles as the DDL executor: migrations and trigger maintenance only
 * need `query(sql, params)`.
 */
export const poolSql = pool as unknown as SqlClient;

export const db = drizzle(pool, { schema, mode: "default" });

let ready: Promise<void> | null = null;

/**
 * Applies the idempotent MySQL schema, then seeds the first admin (random
 * one-time password, printed once to the logs), any missing invoice records and
 * the demo data. Safe to call repeatedly.
 */
export function ensureDatabase(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await runMigrations(poolSql);
      await seedAdminUser(db);
      await ensureMissingInvoices(db);
      await seedIfEmpty(db);
      // Catch-up on boot: take an automatic backup if the newest is >24h old.
      await ensureAutomaticBackup();
    })().catch((error) => {
      // Forget the failure so the next call can retry after the cause is fixed.
      ready = null;
      throw error;
    });
  }
  return ready;
}

export type Db = typeof db;
