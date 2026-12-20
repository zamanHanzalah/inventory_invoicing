import bcrypt from "bcryptjs";
import { testPool } from "./test-db";

/**
 * Ensures the protected `admin` account exists in the test database so the
 * user-purge test can assert it survives. Idempotent: an existing `admin` row
 * is left untouched (its password is not reset); only a missing row is created.
 */
export const MAIN_ADMIN_USERNAME = "admin";

export async function ensureMainAdminExists(): Promise<void> {
  const [rows] = await testPool().query(
    "SELECT id FROM users WHERE lower(username) = 'admin' LIMIT 1",
  );
  if ((rows as Array<{ id: number }>).length > 0) return;

  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(`Admin!${Date.now().toString()}`, 10);
  await testPool().query(
    `INSERT INTO users (username, password_hash, role, is_active, must_change_password, created_at, updated_at)
     VALUES (?, ?, 'admin', 1, 0, ?, ?)`,
    [MAIN_ADMIN_USERNAME, passwordHash, now, now],
  );
}
