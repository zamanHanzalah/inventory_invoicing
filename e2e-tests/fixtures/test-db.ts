import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { normalizeDatabaseUrl } from "../../server/db/connectionUrl";

/**
 * Loads DATABASE_URL from the project's .env file when the test runner process
 * does not already have it (Playwright's config does not load .env itself).
 */
function readDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const filename of [".env", "database.env"]) {
    try {
      const text = fs.readFileSync(path.resolve(process.cwd(), filename), "utf8");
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
      // Missing file — try the next candidate.
    }
  }
  throw new Error(
    "DATABASE_URL is not set. Add your Supabase Postgres connection string to .env.",
  );
}

/**
 * Small connection helper for the end-to-end fixtures.
 *
 * The app talks to Supabase Postgres directly (via `pg`), and the tests seed
 * their own disposable accounts the same way — using the app's own
 * DATABASE_URL from `.env` (the dedicated `ledger_app` role), never a
 * separate copy of the database.
 */
let pool: Pool | null = null;

export function testPool(): Pool {
  if (!pool) {
    const url = normalizeDatabaseUrl(readDatabaseUrl());
    pool = new Pool({
      connectionString: url,
      ssl: /\bsslmode=disable\b/.test(url)
        ? false
        : { rejectUnauthorized: false },
      max: 2,
    });
  }
  return pool;
}

/** Closes the fixture pool (call in test.afterAll to let the process exit). */
export async function closeTestPool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}
