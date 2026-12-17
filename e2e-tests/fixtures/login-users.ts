import bcrypt from "bcryptjs";
import { testPool } from "./test-db";

/**
 * Dedicated, throwaway sign-in accounts for the security tests. They are
 * refreshed (or created) directly in the Postgres database so the tests never
 * depend on the user's own accounts and never touch the default admin password.
 */
export const MANAGER_USER = {
  username: "e2e.manager",
  password: "E2eManager!pass",
} as const;

export async function ensureSecurityTestUsers(): Promise<void> {
  const pool = testPool();
  const now = new Date().toISOString();
  for (const account of [MANAGER_USER]) {
    const passwordHash = bcrypt.hashSync(account.password, 10);
    await pool.query(
      `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at)
       VALUES ($1, $2, 'manager', true, $3, $3)
       ON CONFLICT (username) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         role = 'manager',
         is_active = true,
         updated_at = EXCLUDED.updated_at`,
      [account.username, passwordHash, now],
    );
  }
}
