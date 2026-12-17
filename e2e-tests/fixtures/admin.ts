import bcrypt from "bcryptjs";
import { testPool } from "./test-db";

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
  const pool = testPool();
  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(E2E_ADMIN.password, 10);
  await pool.query(
    `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at)
     VALUES ($1, $2, 'admin', true, $3, $3)
     ON CONFLICT (username) DO UPDATE SET
       password_hash = EXCLUDED.password_hash,
       role = 'admin',
       is_active = true,
       updated_at = EXCLUDED.updated_at`,
    [E2E_ADMIN.username, passwordHash, now],
  );
}
