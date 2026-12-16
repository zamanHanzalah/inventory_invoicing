import path from "node:path";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";

/**
 * Dedicated, throwaway sign-in accounts for the security tests. They are
 * refreshed (or created) directly in the local SQLite copy so the tests never
 * depend on the user's own accounts and never touch the default admin password.
 */
export const MANAGER_USER = {
  username: "e2e.manager",
  password: "E2eManager!pass",
} as const;

export function ensureSecurityTestUsers(): void {
  const db = new Database(path.resolve(process.cwd(), "database.sqlite"));
  try {
    db.pragma("busy_timeout = 5000");
    const now = new Date().toISOString();
    for (const account of [MANAGER_USER]) {
      const passwordHash = bcrypt.hashSync(account.password, 10);
      const existing = db
        .prepare("SELECT id FROM users WHERE username = ?")
        .get(account.username) as { id: number } | undefined;

      if (existing) {
        db.prepare(
          "UPDATE users SET password_hash = ?, role = 'manager', is_active = 1, updated_at = ? WHERE id = ?",
        ).run(passwordHash, now, existing.id);
      } else {
        db.prepare(
          "INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, 'manager', 1, ?, ?)",
        ).run(account.username, passwordHash, now, now);
      }
    }
  } finally {
    db.close();
  }
}
