import type { IncomingMessage, ServerResponse } from "node:http";
import express from "express";
import { createApiApp } from "../server/api/app";
import { ensureDatabase } from "../server/db/client";

/**
 * Vercel serverless entrypoint for the Express API.
 *
 * In development the API is mounted inside the Vite dev server by
 * `server/api/plugin.ts` via `server.middlewares.use("/api", createApiApp())`,
 * which strips the `/api` prefix before Express routes the request (so the
 * routers register paths like `/auth/login` and `/orders`). That mount only
 * exists in dev — `vite build` is a static bundle — so on Vercel every
 * `/api/*` request is routed here by `vercel.json` instead.
 *
 * `vercel.json` rewrites `/api/:path*` to this function. The original browser
 * URL is recovered from `x-vercel-original-href` / `x-forwarded-uri` when
 * Vercel rewrote `req.url` to the destination; the request is then re-prefixed
 * with `/api` if needed and handed to the Express app mounted at `/api`. The
 * routers always see the same prefix-free paths they see in dev.
 */

type ApiHandler = express.Express;

let ready: Promise<ApiHandler> | null = null;

function getApp(): Promise<ApiHandler> {
  if (!ready) {
    ready = (async () => {
      // Apply the idempotent schema/seed once per cold start, then cache the
      // app across warm invocations.
      await ensureDatabase();
      const apiApp = createApiApp();
      // Mount at /api so the routers' prefix-free paths (/auth/login,
      // /orders, ...) match the browser's /api/* URLs, exactly as the dev
      // server does with `middlewares.use("/api", createApiApp())`.
      const mounted = express();
      mounted.use("/api", apiApp);
      return mounted;
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

/**
 * Vercel sets `x-vercel-original-href` (and/or `x-forwarded-uri`) to the URL
 * the browser requested — the reliable source for the original path behind a
 * rewrite. Falls back to the raw `req.url` when absent.
 */
function resolveOriginalUrl(req: IncomingMessage): string {
  for (const header of ["x-vercel-original-href", "x-forwarded-uri"] as const) {
    const value = req.headers[header];
    if (typeof value === "string" && value) {
      try {
        const parsed = new URL(value, "http://localhost");
        return `${parsed.pathname}${parsed.search}`;
      } catch {
        // Unparsable — keep looking.
      }
    }
  }
  const url = req.url ?? "/";
  const queryIndex = url.indexOf("?");
  const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const search = queryIndex === -1 ? "" : url.slice(queryIndex);
  // If no header told us the original path and the rewrite left us at the
  // destination, treat the destination as the API root.
  if (pathname === "/api/index" || pathname === "/api/index/") {
    return `/api${search}`;
  }
  if (pathname.startsWith("/api/index/")) {
    return `${pathname.replace("/api/index", "/api")}${search}`;
  }
  return url;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await getApp();

    // Normalise: the Express app is mounted at `/api` so it must receive a URL
    // that starts with `/api`. Recover the original path when Vercel rewrote it
    // to `/api/index`, then make sure the prefix is present exactly once.
    let url = resolveOriginalUrl(req);
    if (!url.startsWith("/api")) {
      url = `/api${url.startsWith("/") ? "" : "/"}${url}`;
    }
    req.url = url;

    app(req as never, res as never);
  } catch (error) {
    console.error("[api] serverless bootstrap failed:", error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message:
              "The server could not reach the database. Check DATABASE_URL and APP_ORIGIN in Vercel.",
          },
        }),
      );
    }
  }
}
