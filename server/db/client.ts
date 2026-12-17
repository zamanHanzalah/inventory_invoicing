import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { runMigrations } from "./migrations";
import {
  backfillInventoryShipmentIds,
  ensureMissingInvoices,
  seedAdminUser,
  seedIfEmpty,
} from "./seed";

/**
 * Loads DATABASE_URL from the project's .env file if it is not already in
 * process.env. The server is bundled with vite.config.ts, where module imports
 * evaluate before the config body runs — so reading .env here (rather than
 * relying on vite's loadEnv) guarantees the connection string is available
 * before the pool is constructed.
 */
function loadDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    const text = fs.readFileSync(envPath, "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      if (trimmed.slice(0, eq).trim() !== "DATABASE_URL") continue;
      const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (value) {
        process.env.DATABASE_URL = value;
        return value;
      }
    }
  } catch {
    // Fall through to the explicit error below.
  }
  throw new Error(
    "DATABASE_URL is not set. Add your Supabase Postgres connection string to .env.",
  );
}

/**
 * Supabase's direct endpoint (db.<ref>.supabase.co) is IPv6-only on free/paid
 * plans without the IPv4 add-on, so it fails to resolve on IPv4-only machines
 * ("ENOTFOUND db.<ref>.supabase.co"). When the configured URL targets the
 * direct host, transparently switch to the region's shared pooler (Supavisor)
 * host `aws-0-<region>.pooler.supabase.com:5432` with the pooler username
 * `postgres.<ref>`, which is reachable over IPv4. A URL already pointing at
 * the pooler (or any other host) is used unchanged.
 */
function normalizeDatabaseUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname;
    const direct = host.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (!direct) return raw;

    const ref = direct[1];
    const region = process.env.SUPABASE_REGION || "eu-central-1";
    parsed.hostname = `aws-0-${region}.pooler.supabase.com`;
    parsed.port = "5432";
    if (!parsed.username.includes(".")) {
      parsed.username = `${parsed.username}.${ref}`;
    }
    console.log(
      `[db] direct Supabase host is IPv6-only; using pooler ${parsed.hostname} (set SUPABASE_REGION to override).`,
    );
    return parsed.toString();
  } catch {
    return raw;
  }
}

const DATABASE_URL = normalizeDatabaseUrl(loadDatabaseUrl());

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: /\bsslmode=disable\b/.test(DATABASE_URL)
    ? false
    : { rejectUnauthorized: false },
  max: 10,
});

export const db = drizzle(pool, { schema });

let ready: Promise<void> | null = null;

/**
 * Applies the Postgres schema (idempotent DDL), then seeds the first admin /
 * demo data on a brand new database. Safe to call repeatedly.
 */
export function ensureDatabase(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await runMigrations(pool);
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
