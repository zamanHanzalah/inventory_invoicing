import bcrypt from "bcryptjs";

const ROUNDS = 10;

/** Hash a plaintext password with bcrypt. Never store plaintext. */
export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, ROUNDS);
}

/** Constant-time-ish bcrypt comparison; safely returns false for bad hashes. */
export function verifyPassword(plain: string, hash: string): boolean {
  if (!hash) return false;
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}
