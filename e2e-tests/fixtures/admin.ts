import path from "node:path";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";

/**
 * Dedicated admin account for end-to-end flows. Local SQLite tests run against
 * a copy of the app's current database, where the seeded admin password may
 * have been changed by the user. Creating/refreshing this separate account
 * keeps the tests self-contained without touching the user's own credentials.
 */
export const E2E_ADMIN = {
  username: "e2e.admin",
  password: "E2eAdmin!pass",
} as const;

export function ensureE2eAdmin(): void {
  const db = new Database(path.resolve(process.cwd(), "database.sqlite"));
  try {
    db.pragma("busy_timeout = 5000");
    const now = new Date().toISOString();
    const passwordHash = bcrypt.hashSync(E2E_ADMIN.password, 10);
    const existing = db
      .prepare("SELECT id FROM users WHERE username = ?")
      .get(E2E_ADMIN.username) as { id: number } | undefined;

    if (existing) {
      db.prepare(
        "UPDATE users SET password_hash = ?, role = 'admin', is_active = 1, updated_at = ? WHERE id = ?",
      ).run(passwordHash, now, existing.id);
    } else {
      db.prepare(
        "INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, 'admin', 1, ?, ?)",
      ).run(E2E_ADMIN.username, passwordHash, now, now);
    }
  } finally {
    db.close();
  }
}
