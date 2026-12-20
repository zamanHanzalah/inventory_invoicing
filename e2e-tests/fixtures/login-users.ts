import bcrypt from "bcryptjs";
import { testPool } from "./test-db";

/**
 * Dedicated, throwaway sign-in accounts for the security tests. They are
 * refreshed (or created) directly in the MySQL database so the tests never
 * depend on the user's own accounts and never touch the default admin password.
 */
export const MANAGER_USER = {
  username: "e2e.manager",
  password: "E2eManager!pass",
} as const;

async function upsertUser(
  username: string,
  password: string,
  role: "admin" | "manager" | "employee",
): Promise<void> {
  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(password, 10);
  await testPool().query(
    `INSERT INTO users (username, password_hash, role, is_active, must_change_password, created_at, updated_at)
     VALUES (?, ?, ?, 1, 0, ?, ?)
     ON DUPLICATE KEY UPDATE
       password_hash = ?,
       role = ?,
       is_active = 1,
       must_change_password = 0,
       updated_at = ?`,
    [username, passwordHash, role, now, now, passwordHash, role, now],
  );
}

export async function ensureSecurityTestUsers(): Promise<void> {
  for (const account of [MANAGER_USER]) {
    await upsertUser(account.username, account.password, "manager");
  }
}

/**
 * Creates (or refreshes) a throwaway employee account used by the masking
 * checks. must_change_password is cleared so the test can go straight to the
 * screens being asserted.
 */
export async function ensureEmployeeUser(
  username: string,
  password: string,
): Promise<void> {
  await upsertUser(username, password, "employee");
}
