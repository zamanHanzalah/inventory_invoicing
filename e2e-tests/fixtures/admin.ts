import bcrypt from "bcryptjs";
import { testSqlite } from "./test-db";

/**
 * Dedicated admin account for end-to-end flows. The seeded admin password may
 * have been changed by the user, so creating/refreshing this separate account
 * keeps the tests self-contained without touching the user's own credentials.
 */
export const E2E_ADMIN = {
  username: "e2e.admin",
  password: "E2eAdmin!pass",
} as const;

export async function ensureE2eAdmin(): Promise<void> {
  const sqlite = testSqlite();
  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(E2E_ADMIN.password, 10);
  // must_change_password = 0: this password is NOT a one-time password, so the
  // account may use the app without being forced through the rotation screen.
  sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, role, is_active, must_change_password, created_at, updated_at)
       VALUES (?, ?, 'admin', 1, 0, ?, ?)
       ON CONFLICT (username) DO UPDATE SET
         password_hash = excluded.password_hash,
         role = 'admin',
         is_active = 1,
         must_change_password = 0,
         updated_at = excluded.updated_at`,
    )
    .run(E2E_ADMIN.username, passwordHash, now, now);
}
