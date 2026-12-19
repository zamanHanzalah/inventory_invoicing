import bcrypt from "bcryptjs";
import { testSqlite } from "./test-db";

/**
 * Dedicated, throwaway sign-in accounts for the security tests. They are
 * refreshed (or created) directly in the SQLite database so the tests never
 * depend on the user's own accounts and never touch the default admin password.
 */
export const MANAGER_USER = {
  username: "e2e.manager",
  password: "E2eManager!pass",
} as const;

export async function ensureSecurityTestUsers(): Promise<void> {
  const sqlite = testSqlite();
  const now = new Date().toISOString();
  for (const account of [MANAGER_USER]) {
    const passwordHash = bcrypt.hashSync(account.password, 10);
    sqlite
      .prepare(
        `INSERT INTO users (username, password_hash, role, is_active, must_change_password, created_at, updated_at)
         VALUES (?, ?, 'manager', 1, 0, ?, ?)
         ON CONFLICT (username) DO UPDATE SET
           password_hash = excluded.password_hash,
           role = 'manager',
           is_active = 1,
           must_change_password = 0,
           updated_at = excluded.updated_at`,
      )
      .run(account.username, passwordHash, now, now);
  }
}

/**
 * Creates (or refreshes) a throwaway employee account used by the masking
 * checks. must_change_password is cleared so the test can go straight to the
 * screens being asserted.
 */
export function ensureEmployeeUser(username: string, password: string): void {
  const sqlite = testSqlite();
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, role, is_active, must_change_password, created_at, updated_at)
       VALUES (?, ?, 'employee', 1, 0, ?, ?)
       ON CONFLICT (username) DO UPDATE SET
         password_hash = excluded.password_hash,
         role = 'employee',
         is_active = 1,
         must_change_password = 0,
         updated_at = excluded.updated_at`,
    )
    .run(username, bcrypt.hashSync(password, 10), now, now);
}
