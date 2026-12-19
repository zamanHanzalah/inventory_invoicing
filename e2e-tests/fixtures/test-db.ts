import Database from "better-sqlite3";
import path from "node:path";

/**
 * Small connection helper for the end-to-end fixtures.
 *
 * The app stores its data in the local SQLite file `./database.sqlite`, and
 * the tests seed their own disposable accounts there directly — the same file
 * the running dev server uses.
 */
let sqlite: Database.Database | null = null;

export function testSqlite(): Database.Database {
  if (!sqlite) {
    sqlite = new Database(path.resolve(process.cwd(), "database.sqlite"));
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 10000");
  }
  return sqlite;
}

/** Closes the fixture connection (call in test.afterAll to let the process exit). */
export async function closeTestPool(): Promise<void> {
  if (sqlite) {
    const db = sqlite;
    sqlite = null;
    db.close();
  }
}
