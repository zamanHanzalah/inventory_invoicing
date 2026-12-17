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
 * Splits a postgres:// URL into its parts WITHOUT URL-encoding surprises, so
 * the rewritten pooler URL is byte-for-byte what the pooler expects.
 */
function splitConnectionString(raw: string): {
  scheme: string;
  userinfo: string;
  host: string;
  pathPart: string;
  queryPart: string;
} | null {
  const schemeIdx = raw.indexOf("://");
  if (schemeIdx === -1) return null;
  const scheme = raw.slice(0, schemeIdx);
  const rest = raw.slice(schemeIdx + 3);
  const slashIdx = rest.search(/[/?]/);
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const afterAuthority = slashIdx === -1 ? "" : rest.slice(slashIdx);
  const atIdx = authority.lastIndexOf("@");
  if (atIdx === -1) return null;
  const userinfo = authority.slice(0, atIdx);
  const host = authority.slice(atIdx + 1);
  const qIdx = afterAuthority.indexOf("?");
  const pathPart = qIdx === -1 ? afterAuthority : afterAuthority.slice(0, qIdx);
  const queryPart = qIdx === -1 ? "" : afterAuthority.slice(qIdx);
  return { scheme, userinfo, host, pathPart, queryPart };
}

/**
 * Supabase's direct endpoint (db.<ref>.supabase.co) is IPv6-only on free/paid
 * plans without the IPv4 add-on, so it fails to resolve on IPv4-only machines
 * ("ENOTFOUND db.<ref>.supabase.co"). When the configured URL targets the
 * direct host, transparently switch to the region's shared pooler (Supavisor)
 * session-mode host `aws-0-<region>.pooler.supabase.com:5432`, whose username
 * must be `postgres.<ref>` (the tenant id). A URL already pointing at the
 * pooler (or any other host) is used unchanged.
 *
 * Note: done as a raw string rebuild rather than mutating `new URL()` fields —
 * assigning `.username` percent-encodes and we want the exact `postgres.<ref>`
 * form the pooler authenticates on.
 */
function normalizeDatabaseUrl(raw: string): string {
  const parts = splitConnectionString(raw);
  if (!parts) return raw;

  const hostOnly = parts.host.replace(/:\d+$/, "");
  const direct = hostOnly.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  if (!direct) return raw;

  const ref = direct[1];
  const region = process.env.SUPABASE_REGION || "eu-central-1";
  const userColon = parts.userinfo.indexOf(":");
  const username =
    userColon === -1 ? parts.userinfo : parts.userinfo.slice(0, userColon);
  const password = userColon === -1 ? "" : parts.userinfo.slice(userColon + 1);

  if (!password) {
    throw new Error(
      "DATABASE_URL is missing the database password. Use: postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres",
    );
  }

  // The pooler authenticates on `<username>.<project-ref>` (tenant id).
  const poolerUser = username.includes(".")
    ? username
    : `${username}.${ref}`;
  const poolerHost = `aws-0-${region}.pooler.supabase.com:5432`;
  const rebuilt = `${parts.scheme}://${poolerUser}:${password}@${poolerHost}${parts.pathPart}${parts.queryPart}`;

  console.log(
    `[db] direct Supabase host is IPv6-only; using pooler ${poolerHost} as ${poolerUser} (set SUPABASE_REGION to override).`,
  );
  return rebuilt;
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
