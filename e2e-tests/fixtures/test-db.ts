import "dotenv/config";
import mysql from "mysql2/promise";

/**
 * Small connection pool for the end-to-end fixtures.
 *
 * The app stores its data in the MySQL database configured by DB_HOST / DB_PORT
 * / DB_USER / DB_PASSWORD / DB_NAME (the same `.env` the dev server reads). The
 * tests seed their own disposable accounts there directly — the same database
 * the running server uses.
 */
let pool: mysql.Pool | null = null;

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(
      `[e2e] Missing ${name}. The e2e fixtures read the same DB_* variables as the app (.env).`,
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

export function testPool(): mysql.Pool {
  if (!pool) {
    pool = mysql.createPool({
      host: required("DB_HOST"),
      port: Number(process.env.DB_PORT ?? 3306) || 3306,
      user: required("DB_USER"),
      password: process.env.DB_PASSWORD ?? "",
      database: required("DB_NAME"),
      waitForConnections: true,
      connectionLimit: 2,
      decimalNumbers: true,
      charset: "utf8mb4",
      multipleStatements: false,
      namedPlaceholders: false,
      ssl: sslOption(),
    });
  }
  return pool;
}

/** Closes the fixture pool (call in test.afterAll to let the process exit). */
export async function closeTestPool(): Promise<void> {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}

/** Names of the immutability / append-only triggers installed on the schema. */
export async function installedTriggerNames(): Promise<string[]> {
  const [rows] = await testPool().query(
    "SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()",
  );
  return (rows as Array<{ name: string }>).map((row) => row.name);
}
