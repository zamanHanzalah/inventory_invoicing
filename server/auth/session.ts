import crypto from "node:crypto";
import type { Request, Response } from "express";

export const SESSION_COOKIE = "ledger_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

let cachedSecret: string | null = null;
let cachedFromEnv = false;

/**
 * Session signing secret from SESSION_SECRET (loaded from .env by vite.config).
 * Falls back to a random per-process secret so the app never ships with a
 * hard-coded secret; sessions simply reset when the process restarts.
 */
export function getSessionSecret(): string {
  if (cachedSecret) return cachedSecret;
  const fromEnv = process.env.SESSION_SECRET;
  const isProduction = process.env.NODE_ENV === "production";
  const secretOk = Boolean(fromEnv && fromEnv.length >= 16);

  if (secretOk) {
    cachedSecret = fromEnv as string;
    cachedFromEnv = true;
  } else if (isProduction) {
    // In production an ephemeral secret is a configuration bug: every deploy
    // would silently sign everyone out, and a weak/absent secret makes forged
    // session cookies a real guessing surface. Refuse to boot instead.
    throw new Error(
      "[auth] SESSION_SECRET must be set to at least 16 characters in production. " +
        "Generate one with: openssl rand -hex 32",
    );
  } else {
    console.warn(
      "[auth] SESSION_SECRET is not set — using a random per-process secret. Sessions will reset on restart.",
    );
    cachedSecret = crypto.randomBytes(32).toString("hex");
  }
  return cachedSecret;
}

export function sessionSecretSource(): "env" | "ephemeral" {
  return cachedFromEnv ? "env" : "ephemeral";
}

export type SessionPayload = {
  uid: number;
  iat: number;
  exp: number;
  /** Fingerprint of the password hash so password changes invalidate old tokens. */
  pwv: string;
};

export function passwordFingerprint(passwordHash: string): string {
  return crypto
    .createHash("sha256")
    .update(passwordHash)
    .digest("hex")
    .slice(0, 16);
}

function sign(data: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(data)
    .digest("base64url");
}

export function createSessionToken(userId: number, passwordHash: string): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    uid: userId,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
    pwv: passwordFingerprint(passwordHash),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifySessionToken(
  token: string | undefined | null,
): SessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = sign(body);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as SessionPayload;
    if (
      !payload ||
      typeof payload.uid !== "number" ||
      typeof payload.exp !== "number" ||
      typeof payload.pwv !== "string"
    ) {
      return null;
    }
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (key !== name) continue;
    const rawValue = part.slice(index + 1).trim();
    // A malformed percent-escape (e.g. a truncated cookie from another app on
    // the same host, or an attacker-chosen value) must not throw — that would
    // turn every request into a 500 instead of "not signed in".
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Loopback hosts used by local dev / the Playwright test harness. */
function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "").toLowerCase();
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name === "127.0.0.1" ||
    name === "[::1]" ||
    name === "::1"
  );
}

/**
 * The session cookie is marked `Secure` by default so a misconfigured TLS
 * termination (a proxy that does not send X-Forwarded-Proto, or plain-HTTP
 * access on a network) can never leak the token in cleartext.
 *
 * Two exceptions keep local development and the Playwright harness working:
 *  - an explicit `SESSION_COOKIE_SECURE=false` opts out, and
 *  - a request to a loopback host over plain HTTP (localhost dev only) may
 *    omit `Secure`, since loopback traffic never leaves the machine.
 *
 * `secure` is the per-request TLS detection (`isSecureRequest`).
 */
export function sessionCookieSecure(
  secure = false,
  req?: Request,
): boolean {
  if (secure) return true;
  if (process.env.SESSION_COOKIE_SECURE === "false") return false;
  if (req && isLoopbackHost(req.headers.host)) {
    // Loopback-only: safe to omit Secure so http://localhost dev works.
    const proto = req.headers["x-forwarded-proto"];
    const value = Array.isArray(proto) ? proto[0] : proto;
    const forwardedHttps =
      typeof value === "string" && value.split(",")[0].trim() === "https";
    return forwardedHttps ? true : false;
  }
  return true;
}

export function setSessionCookie(
  res: Response,
  token: string,
  secure = false,
  req?: Request,
): void {
  const secureFlag = sessionCookieSecure(secure, req);
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureFlag ? "; Secure" : ""}`,
  );
}

export function clearSessionCookie(
  res: Response,
  secure = false,
  req?: Request,
): void {
  const secureFlag = sessionCookieSecure(secure, req);
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag ? "; Secure" : ""}`,
  );
}

/** True when the request was served over TLS (direct or behind a proxy). */
export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers["x-forwarded-proto"];
  const value = Array.isArray(proto) ? proto[0] : proto;
  return typeof value === "string" && value.split(",")[0].trim() === "https";
}
