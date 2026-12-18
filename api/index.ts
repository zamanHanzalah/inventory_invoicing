import type { IncomingMessage, ServerResponse } from "node:http";
import express from "express";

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
 * `vercel.json` rewrites `/api/:path*` to this function. When Vercel invokes a
 * Node function it sets `req.url` to the matched rewrite destination
 * (`/api/index`), and the original URL the browser requested arrives in the
 * `x-vercel-original-href` / `x-forwarded-uri` headers (when the call came
 * through the platform router rather than a direct function invocation). The
 * original pathname/search is recovered, prefixed with `/api`, and handed to
 * Express mounted at `/api` so the routers see the same prefix-free paths as
 * in dev.
 *
 * Important: the heavy app modules (Express routers, the database client) are
 * imported *lazily inside the handler's try/catch* rather than at the top of
 * the file. A static import that throws while being evaluated would crash the
 * function during module load — Vercel reports that only as a bare
 * `FUNCTION_INVOCATION_FAILED` 500 with no JSON body — whereas importing
 * inside the try/catch turns the same failure into a readable JSON error.
 */

type ApiHandler = express.Express;

let ready: Promise<ApiHandler> | null = null;

function getApp(): Promise<ApiHandler> {
  if (!ready) {
    ready = (async () => {
      // Dynamic imports: evaluated inside this promise, so any failure here
      // (a bad import, a bad env value, a DB bootstrap error) is caught by the
      // handler below and reported as JSON instead of crashing the function.
      const [{ ensureDatabase }, { createApiApp }] = await Promise.all([
        import("../server/db/client"),
        import("../server/api/app"),
      ]);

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

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function parsePath(
  value: string,
  base = "http://localhost",
): { pathname: string; search: string } | null {
  try {
    const parsed = new URL(value, base);
    return { pathname: parsed.pathname, search: parsed.search };
  } catch {
    return null;
  }
}

/**
 * Recovers the browser-requested path+query for this request.
 *
 * Vercel rewrites `/api/:path*` to `/api/index`, so the raw `req.url` after
 * the rewrite no longer identifies the endpoint. `x-vercel-original-href`
 * (and `x-forwarded-uri`) carry the original URL. The destination is then
 * mapped back to its `/api/...` source path:
 *   /api/index            → /api
 *   /api/index/auth/me    → /api/auth/me
 * A request that arrives with a path besides the destination (e.g. an
 * invocation made directly against the function) is passed through as-is.
 */
function resolveOriginalUrl(req: IncomingMessage): string {
  for (const header of ["x-vercel-original-href", "x-forwarded-uri"] as const) {
    const raw = firstHeader(req.headers[header] as string | string[] | undefined);
    if (typeof raw === "string" && raw) {
      const parsed = parsePath(raw);
      if (parsed) return `${parsed.pathname}${parsed.search}`;
    }
  }
  const rawUrl = req.url ?? "/";
  const parsed = parsePath(rawUrl, "http://localhost") ?? {
    pathname: rawUrl,
    search: "",
  };
  const { pathname, search } = parsed;
  if (pathname === "/api/index" || pathname === "/api/index/") {
    return `/api${search}`;
  }
  if (pathname.startsWith("/api/index/")) {
    return `${pathname.replace("/api/index", "/api")}${search}`;
  }
  return `${pathname}${search}`;
}

function normalizeApiUrl(url: string): string {
  // Ensure the URL starts with exactly one `/api` prefix, then pass the rest
  // through untouched. `x-vercel-original-href` is a full URL path which may
  // include a query string.
  let path = url;
  let search = "";
  const queryIndex = path.indexOf("?");
  if (queryIndex !== -1) {
    search = path.slice(queryIndex);
    path = path.slice(0, queryIndex);
  }

  // Collapse any duplicated leading /api prefixes.
  while (path === "/api/api" || path.startsWith("/api/api/")) {
    path = path.slice(4);
  }
  if (path === "/api") return `/api${search}`;
  if (path.startsWith("/api/")) return `${path}${search}`;
  if (path === "" || path === "/") return `/api${search}`;
  if (path.startsWith("/")) return `/api${path}${search}`;
  return `/api/${path}${search}`;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const app = await getApp();

    // Ensure the Express app, mounted at `/api`, receives a URL that starts
    // with `/api`. The original path is recovered from the rewrite headers
    // first, then normalized to exactly one `/api` prefix.
    req.url = normalizeApiUrl(resolveOriginalUrl(req));

    app(req as never, res as never);
  } catch (error) {
    const detail = describeError(error);

    // Surface the cause in the function logs (Vercel → Deployment → Logs).
    console.error("[api] serverless bootstrap failed:", error);
    console.error(
      "[api] bootstrap context:",
      JSON.stringify({
        hasDatabaseUrl: Boolean(
          process.env.DATABASE_URL || process.env.SUPABASE_DB_URL,
        ),
        hasSessionSecret: Boolean(process.env.SESSION_SECRET),
        hasAppOrigin: Boolean(process.env.APP_ORIGIN),
        vercelEnv: process.env.VERCEL_ENV ?? null,
      }),
    );

    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message:
              "The server could not start its database connection. Check DATABASE_URL, SESSION_SECRET and APP_ORIGIN in Vercel.",
            // Useful for debugging; shown on preview/dev, omitted in production.
            detail:
              process.env.VERCEL_ENV === "production" ? undefined : detail,
          },
        }),
      );
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
