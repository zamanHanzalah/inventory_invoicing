import type { Plugin } from "vite";
import { ensureDatabase } from "../db/client";
import { createApiApp } from "./app";

/**
 * Mounts the Express API on the Vite dev server at /api, so the whole app
 * (UI + SQLite backend) runs from a single `npm run dev` process.
 */
export function apiPlugin(): Plugin {
  return {
    name: "ledger-sqlite-api",
    apply: "serve",
    async configureServer(server) {
      try {
        await ensureDatabase();
        console.log("[ledger] SQLite database ready");
      } catch (error) {
        console.error("[ledger] Database initialisation failed:", error);
      }

      server.middlewares.use("/api", createApiApp());
    },
  };
}
