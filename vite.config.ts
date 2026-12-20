import path from "node:path";
import { defineConfig, loadEnv, type PluginOption } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";

/**
 * Database / session variables the dev server reads from the process env.
 * `.env` is the source of truth in dev: a stale value inherited from the parent
 * process (e.g. set at server spawn) must not win when the user has since
 * edited .env — otherwise connection fixes need a full restart instead of the
 * automatic restart on .env change.
 */
const SERVER_ENV_KEYS = [
  "SESSION_SECRET",
  "DB_HOST",
  "DB_PORT",
  "DB_USER",
  "DB_PASSWORD",
  "DB_NAME",
  "DB_CONNECTION_LIMIT",
  "DB_SSL",
  "APP_ORIGIN",
  "TRUST_PROXY",
  "SESSION_COOKIE_SECURE",
];

export default defineConfig(async ({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const key of SERVER_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined && value !== "") {
      process.env[key] = value;
    }
  }

  const plugins: PluginOption[] = [dyadComponentTagger(), react()];

  // The API (and with it every database import) is mounted only while serving
  // in dev. `vite build` produces the static UI bundle alone; the production
  // server is built separately from server/index.ts.
  if (command === "serve") {
    const { apiPlugin } = await import("./server/api/plugin");
    plugins.unshift(apiPlugin());
  }

  return {
    server: {
      host: "::",
      port: 8080,
    },
    plugins,
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
