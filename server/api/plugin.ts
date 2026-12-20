import type { Plugin } from "vite";
import { ensureDatabase } from "../db/client";
import { createApiApp } from "./app";
import { startBackupScheduler } from "./backups";

/**
 * DEV ONLY: mounts the Express API on the Vite dev server at /api, so the whole
 * app (UI + MySQL-backed API) runs from a single `npm run dev` process.
 *
 * `vite build` never loads this plugin — the production server lives in
 * `server/index.ts` (bundled to `server.js`), so no database code can end up in
 * the browser bundle.
 */
export function apiPlugin(): Plugin {
  return {
    name: "ledger-mysql-api",
    apply: "serve",
    async configureServer(server) {
      try {
        await ensureDatabase();
        startBackupScheduler();
        console.log("[ledger] MySQL database ready");
      } catch (error) {
        console.error("[ledger] Database initialisation failed:", error);
      }

      server.middlewares.use("/api", createApiApp());
    },
  };
}
