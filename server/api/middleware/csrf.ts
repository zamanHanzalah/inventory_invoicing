import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Host[:port] of the request, honouring the proxy headers when present. */
function requestHosts(req: Request): string[] {
  const hosts = new Set<string>();
  const host = req.headers.host;
  if (typeof host === "string" && host) hosts.add(host.toLowerCase());

  const forwarded = req.headers["x-forwarded-host"];
  const forwardedHost = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (forwardedHost) {
    for (const part of forwardedHost.split(",")) {
      const value = part.trim().toLowerCase();
      if (value) hosts.add(value);
    }
  }
  return [...hosts];
}

function originHost(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF defense in depth for cookie-authenticated, state-changing requests.
 *
 * 1. Any request that carries an `Origin` or `Referer` header must come from the
 *    app's own host — a cross-site page can never present a matching origin.
 * 2. Mutating requests must use `application/json` (cross-site HTML forms can
 *    only send `text/plain` or form-encoded bodies).
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  const hosts = requestHosts(req);
  const source = req.headers.origin ?? req.headers.referer;
  if (typeof source === "string" && source) {
    const host = originHost(source);
    if (!host || hosts.length === 0 || !hosts.includes(host)) {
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
