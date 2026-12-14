import express from "express";
import { sql } from "drizzle-orm";
import { DB_PATH, db } from "../db/client";
import { migrationCount } from "../db/migrations";
import { errorHandler } from "./errors";
import { shipmentsRouter } from "./routes/shipments";
import { modelsRouter } from "./routes/models";
import { ordersRouter } from "./routes/orders";
import { invoiceRouter } from "./routes/invoice";
import { inventoryRouter } from "./routes/inventory";
import { statsRouter } from "./routes/stats";

export function createApiApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "512kb" }));

  app.use((req, _res, next) => {
    console.log(`[api] ${req.method} ${req.originalUrl}`);
    next();
  });

  app.get("/health", (_req, res) => {
    let ok = true;
    let error: string | null = null;
    try {
      db.get(sql`select 1`);
    } catch (err) {
      ok = false;
      error = err instanceof Error ? err.message : String(err);
    }
    res.status(ok ? 200 : 500).json({
      ok,
      database: DB_PATH,
      migrations: migrationCount(),
      error,
    });
  });

  app.use(shipmentsRouter);
  app.use(modelsRouter);
  app.use(ordersRouter);
  app.use(invoiceRouter);
  app.use(inventoryRouter);
  app.use(statsRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Endpoint not found." },
    });
  });

  app.use(errorHandler);

  return app;
}
