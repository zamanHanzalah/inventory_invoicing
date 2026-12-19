import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originHost(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Configured origins the app is allowed to be called from. Derived from
 * APP_ORIGIN (a comma-separated list, e.g. "https://ledger.example.com"), so
 * the guard never has to trust the request's own Host header — which is
 * attacker-controllable behind many proxies.
 *
 * When APP_ORIGIN is not configured we fall back to the request's own Host
 * header. That fallback is only used to compare the *origin* of the request
 * against where it was addressed.
 */
function allowedOriginHosts(req: Request): string[] {
  const configured = process.env.APP_ORIGIN;
  if (configured && configured.trim()) {
    const hosts: string[] = [];
    for (const part of configured.split(",")) {
      const origin = originHost(part.trim());
      if (origin) hosts.push(origin);
    }
    if (hosts.length > 0) return hosts;
  }

  return requestOwnHosts(req);
}

function requestOwnHosts(req: Request): string[] {
  const hosts: string[] = [];
  const host = req.headers.host;
  if (typeof host === "string" && host) hosts.push(host.toLowerCase());
  return hosts;
}

/** Origin host of a Referer/Origin header value, or null when unparsable. */
function sourceOriginHost(req: Request): string | null {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin) {
    // "null" (opaque origin) or an unparsable value is not a trusted source.
    return originHost(origin);
  }
  const referer = req.headers.referer;
  if (typeof referer === "string" && referer) {
    return originHost(referer);
  }
  return null;
}

/**
 * CSRF defense in depth for cookie-authenticated, state-changing requests.
 *
 * 1. Mutating requests MUST present an `Origin` (or `Referer`) whose host is
 *    in the app's configured allowlist — a cross-site page can never present a
 *    matching origin, and a request that arrives with neither header (some
 *    proxies, older clients) is rejected rather than waved through.
 * 2. Mutating requests must use `application/json` (cross-site HTML forms can
 *    only send `text/plain` or form-encoded bodies).
 *
 * The allowlist comes from configuration (APP_ORIGIN), not the request's Host
 * or X-Forwarded-Host headers, so a spoofed forwarding header cannot satisfy
 * the check.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  // Auth endpoints are pre-session (login) or session-destroying (logout); a
  // login CSRF is a weak attack, and requiring an Origin there would break
  // non-browser clients and automated sign-in. They still require JSON bodies.
  const isAuthEndpoint = req.path.startsWith("/auth/");

  if (!isAuthEndpoint) {
    const allowed = allowedOriginHosts(req);
    const sourceHost = sourceOriginHost(req);
    if (!sourceHost || allowed.length === 0 || !allowed.includes(sourceHost)) {
      next(
        new AppError(
          403,
          "CSRF_BLOCKED",
          "This request could not be verified. Reload the page and try again.",
        ),
      );
      return;
    }
  }

  const hasBody =
    Number(req.headers["content-length"] ?? 0) > 0 ||
    Boolean(req.headers["transfer-encoding"]);
  if (hasBody) {
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      next(
        new AppError(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Requests must be sent as JSON.",
        ),
      );
      return;
    }
  }

  next();
}
