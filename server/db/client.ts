import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { runMigrations } from "./migrations";
import { normalizeDatabaseUrl } from "./connectionUrl";
import {
  backfillInventoryShipmentIds,
  ensureMissingInvoices,
  seedAdminUser,
  seedIfEmpty,
} from "./seed";

/**
 * Resolves the connection string from, in order:
 *   1. process.env.DATABASE_URL (set by vite.config's loadEnv / the shell)
 *   2. the project's .env file (vite's config body runs AFTER module imports
 *      are evaluated, so reading the file here guarantees the value exists
 *      when the pool is constructed — a plain `import` line would run first)
 *   3. SUPABASE_DB_URL (the secret Dyad provisions for Supabase projects)
 *
 * Returns null when none is set. Callers turn that into a clear runtime
 * error (the dev server must still start so the UI can render an explanation).
 */
function readEnvValue(key: string): string | null {
  const fromEnv = process.env[key];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  // `database.env` is a gitignored copy of DATABASE_URL for environments that
  // skip dotfiles (e.g. the Dyad test sandbox); `.env` stays the source of truth.
  for (const filename of [".env", "database.env"]) {
    const envPath = path.resolve(process.cwd(), filename);
    try {
      const text = fs.readFileSync(envPath, "utf8");
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq === -1) continue;
        if (trimmed.slice(0, eq).trim() !== key) continue;
        const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
        if (value) {
          process.env[key] = value;
          return value;
        }
      }
    } catch {
      // Missing file — try the next candidate.
    }
  }
  return null;
}

/**
 * Resolves the connection string. Called lazily (never at module load) so a
 * malformed value fails inside the request handler — where it becomes a
 * readable JSON error — instead of crashing the serverless function while it
 * is being imported (Vercel: FUNCTION_INVOCATION_FAILED).
 */
function resolveDatabaseUrl(): string | null {
  const raw = readEnvValue("DATABASE_URL") ?? readEnvValue("SUPABASE_DB_URL");
  if (!raw) return null;
  return normalizeDatabaseUrl(raw);
}

/**
 * Tuning for serverless (Vercel) vs local dev.
 *
 * Serverless functions are many short-lived processes, so a big pool per
 * instance would exhaust the Supabase pooler. When running on Vercel we keep
 * the pool tiny and use the Supavisor transaction-mode pooler (port 6543)
 * when the URL targets the shared pooler host — session mode (5432) pins one
 * backend per function instance.
 */
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

function serverlessConnectionString(url: string): string {
  if (!isServerless) return url;
  // Only touch Supabase's shared pooler host; leave explicit URLs alone.
  if (/pooler\.supabase\.com(:\d+)?/i.test(url) && !/\bpool_mode=/.test(url)) {
    const withPort =
      /pooler\.supabase\.com:\d+/i.test(url)
        ? url.replace(/pooler\.supabase\.com:\d+/i, "pooler.supabase.com:6543")
        : url.replace(/pooler\.supabase\.com/i, "pooler.supabase.com:6543");
    return withPort;
  }
  return url;
}

/**
 * Pool + drizzle handle.
 *
 * This module is only imported lazily (see api/index.ts) — the serverless
 * entrypoint does `await import("../server/db/client")` inside its handler's
 * try/catch, and the dev plugin imports it after boot. So building the pool at
 * module scope cannot crash the function during load: any failure happens
 * while the handler is running, where it becomes a readable JSON error instead
 * of Vercel's bare FUNCTION_INVOCATION_FAILED.
 */
const resolvedUrl = resolveDatabaseUrl();

export const pool: Pool = new Pool(
  resolvedUrl
    ? {
        connectionString: serverlessConnectionString(resolvedUrl),
        ssl: /\bsslmode=disable\b/.test(resolvedUrl)
          ? false
          : { rejectUnauthorized: false },
        max: isServerless ? 1 : 10,
        idleTimeoutMillis: isServerless ? 10_000 : 30_000,
        connectionTimeoutMillis: isServerless ? 25_000 : 10_000,
      }
    : {
        // Never connected: any query fails with a helpful message.
        connectionString: "postgresql://invalid:invalid@127.0.0.1:1/invalid",
        connectionTimeoutMillis: 1,
      },
);

if (!resolvedUrl) {
  console.error(
    "[db] DATABASE_URL is not set. Add your Supabase Postgres connection string to .env (or the Vercel project's environment variables).",
  );
}

export const db = drizzle(pool, { schema });

let ready: Promise<void> | null = null;

/**
 * Transient Postgres/network errors that can occur during a cold start while
 * several serverless instances boot against the same pooler at once. They are
 * safe to retry because every bootstrap step is idempotent.
 */
function isTransientBootstrapError(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  if (["40P01", "55P03", "57014", "53300", "08000", "08003", "08006"].includes(code)) {
    return true;
  }
  return /deadlock detected|could not obtain lock|connection terminated|timeout expired while waiting for a connection|too many clients|remaining connection slots/i.test(
    message,
  );
}

async function bootstrapDatabase(): Promise<void> {
  await runMigrations(pool);
  await backfillInventoryShipmentIds(db);
  await seedAdminUser(db);
  await ensureMissingInvoices(db);
  await seedIfEmpty(db);
}

const BOOTSTRAP_ATTEMPTS = 4;

/**
 * Applies the Postgres schema (idempotent DDL), then seeds the first admin /
 * demo data on a brand new database. Safe to call repeatedly.
 *
 * On serverless platforms a fresh instance can cold-start at the same time as
 * several others; a transient lock/connection error is retried a few times
 * before failing the request.
 */
export function ensureDatabase(): Promise<void> {
  if (!ready) {
    if (!resolveDatabaseUrl()) {
      return Promise.reject(
        new Error(
          "DATABASE_URL is not set. Add your Supabase Postgres connection string to the app's environment.",
        ),
      );
    }
    ready = (async () => {
      for (let attempt = 1; attempt <= BOOTSTRAP_ATTEMPTS; attempt += 1) {
        try {
          await bootstrapDatabase();
          return;
        } catch (error) {
          if (
            attempt === BOOTSTRAP_ATTEMPTS ||
            !isTransientBootstrapError(error)
          ) {
            throw error;
          }
          const delayMs = attempt * 500;
          console.warn(
            `[db] bootstrap attempt ${attempt} failed transiently — retrying in ${delayMs}ms:`,
            (error as { message?: unknown }).message,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    })().catch((error) => {
      // Forget the failure so the next call can retry after the cause is fixed.
      ready = null;
      throw error;
    });
  }
  return ready;
}

export type Db = typeof db;
