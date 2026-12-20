import express from "express";
import { pool } from "../db/client";
import { migrationCount } from "../db/migrations";
import { sessionSecretSource } from "../auth/session";
import { errorHandler } from "./errors";
import { resolveSessionUser } from "./middleware/auth";
import { csrfGuard } from "./middleware/csrf";
import { shipmentsRouter } from "./routes/shipments";
import { modelsRouter } from "./routes/models";
import { ordersRouter } from "./routes/orders";
import { packingRouter } from "./routes/packing";
import { invoiceRouter } from "./routes/invoice";
import { databaseRouter } from "./routes/database";
import { backupsRouter } from "./routes/backups";
import { inventoryRouter } from "./routes/inventory";
import { statsRouter } from "./routes/stats";
import { reportsRouter } from "./routes/reports";
import { authRouter } from "./routes/auth";
import { customersRouter } from "./routes/customers";
import { suppliersRouter } from "./routes/suppliers";
import { usersRouter } from "./routes/users";
import { auditLogsRouter } from "./routes/auditLogs";

/**
 * Proxy topology: by default no proxy is trusted, so req.ip is the socket
 * address and a client cannot spoof it via X-Forwarded-For. Set
 * TRUST_PROXY (e.g. "1" or "loopback") when the app runs behind a known proxy.
 */
function trustProxySetting(): boolean | number | string {
  const raw = process.env.TRUST_PROXY;
  if (!raw) return false;

  if (raw === "true") return true;
  if (raw === "false") return false;
  const asNumber = Number(raw);
  return Number.isInteger(asNumber) ? asNumber : raw;
}

/**
 * Baseline security response headers. The app is a self-hosted single-origin
 * bundle (Vite builds one JS/CSS bundle, no CDN assets), so a strict CSP with
 * no remote origins works without breaking anything.
 */
export function applySecurityHeaders(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; " +
      "script-src 'self'; " +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; " +
      "font-src 'self' data:; " +
      "connect-src 'self'; " +
      "frame-ancestors 'none'; " +
      "base-uri 'self'; " +
      "form-action 'self'",
  );
  if (req.secure || (req.headers["x-forwarded-proto"] ?? "").toString().split(",")[0].trim() === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

export function createApiApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxySetting());
  app.use(applySecurityHeaders);
  app.use(express.json({ limit: "512kb" }));
  app.use(csrfGuard);

  app.use((req, _res, next) => {
    console.log(`[api] ${req.method} ${req.originalUrl}`);
    next();
  });

  app.get("/health", async (req, res) => {
    let ok = true;
    try {
      await pool.query("SELECT 1");
    } catch (error) {
      ok = false;
      console.error("[api] health check failed:", error);
    }

    // Unauthenticated callers get a bare status flag — never error text.
    const actor = await resolveSessionUser(req);
    if (!actor || actor.role !== "admin") {
      res.status(ok ? 200 : 500).json({ ok });
      return;
    }

    res.status(ok ? 200 : 500).json({
      ok,
      database: "mysql",
      migrations: migrationCount(),
      sessionSecret: sessionSecretSource(),
    });
  });

  app.use(authRouter);
  app.use(customersRouter);
  app.use(suppliersRouter);
  app.use(usersRouter);
  app.use(auditLogsRouter);
  app.use(shipmentsRouter);
  app.use(modelsRouter);
  app.use(ordersRouter);
  app.use(packingRouter);
  app.use(invoiceRouter);
  app.use(inventoryRouter);
  app.use(statsRouter);
  app.use(reportsRouter);
  app.use(databaseRouter);
  app.use(backupsRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Endpoint not found." },
    });
  });

  app.use(errorHandler);

  return app;
}
