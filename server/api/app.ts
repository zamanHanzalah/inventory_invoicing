import express from "express";
import { sql } from "drizzle-orm";
import { DB_PATH, db } from "../db/client";
import { migrationCount } from "../db/migrations";
import { sessionSecretSource } from "../auth/session";
import { errorHandler } from "./errors";
import { resolveSessionUser } from "./middleware/auth";
import { shipmentsRouter } from "./routes/shipments";
import { modelsRouter } from "./routes/models";
import { ordersRouter } from "./routes/orders";
import { packingRouter } from "./routes/packing";
import { invoiceRouter } from "./routes/invoice";
import { databaseRouter } from "./routes/database";
import { inventoryRouter } from "./routes/inventory";
import { statsRouter } from "./routes/stats";
import { authRouter } from "./routes/auth";
import { customersRouter } from "./routes/customers";
import { suppliersRouter } from "./routes/suppliers";
import { usersRouter } from "./routes/users";
import { auditLogsRouter } from "./routes/auditLogs";

export function createApiApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "512kb" }));

  app.use((req, _res, next) => {
    console.log(`[api] ${req.method} ${req.originalUrl}`);
    next();
  });

  app.get("/health", (req, res) => {
    let ok = true;
    let error: string | null = null;
    try {
      db.get(sql`select 1`);
    } catch (err) {
      ok = false;
      error = err instanceof Error ? err.message : String(err);
    }

    const actor = resolveSessionUser(req);
    const detailed = actor && (actor.role === "admin" || actor.role === "manager");
    if (!detailed) {
      res.status(ok ? 200 : 500).json({ ok, error });
      return;
    }

    res.status(ok ? 200 : 500).json({
      ok,
      database: DB_PATH,
      migrations: migrationCount(),
      sessionSecret: sessionSecretSource(),
      error,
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
  app.use(databaseRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Endpoint not found." },
    });
  });

  app.use(errorHandler);

  return app;
}
