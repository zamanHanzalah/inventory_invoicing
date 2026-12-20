import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { createApiApp } from "./api/app";
import { ensureDatabase } from "./db/client";

/**
 * Production server entry (Hostinger Web App / any Node host).
 *
 * Serves the Express API under /api, the built client bundle from `dist/`, and
 * an SPA fallback so deep links (e.g. /orders/12) resolve to index.html.
 * Bundled to `server.js` by scripts/build-server.mjs.
 */
const PORT = Number(process.env.PORT) || 3000;

async function main(): Promise<void> {
  await ensureDatabase();

  const app = express();
  app.disable("x-powered-by");

  app.use("/api", createApiApp());

  const distDir = path.resolve(process.cwd(), "dist");
  const indexFile = path.join(distDir, "index.html");
  app.use(express.static(distDir));

  // Express 5 has no plain "*" wildcard route, so the SPA fallback is a
  // middleware that only answers GET/HEAD for non-API paths.
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    if (!fs.existsSync(indexFile)) {
      res
        .status(404)
        .type("text/plain")
        .send("Client bundle not found. Run `npm run build` first.");
      return;
    }
    res.sendFile(indexFile);
  });

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[server] listening on http://0.0.0.0:${PORT}`);
  });
}

main().catch((error) => {
  console.error("[server] failed to start:", error);
  process.exit(1);
});
