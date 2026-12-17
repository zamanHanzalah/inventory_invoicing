import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import dyadComponentTagger from "@dyad-sh/react-vite-component-tagger";
import react from "@vitejs/plugin-react-swc";
import { apiPlugin } from "./server/api/plugin";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // The .env file is the source of truth in dev: a stale value inherited from
  // the parent process (e.g. set at server spawn) must not win when the user
  // has since edited .env — otherwise connection-string fixes need a full
  // restart instead of the automatic restart on .env change.
  if (env.SESSION_SECRET) {
    process.env.SESSION_SECRET = env.SESSION_SECRET;
  }
  if (env.DATABASE_URL) {
    process.env.DATABASE_URL = env.DATABASE_URL;
  }

  return {
    server: {
      host: "::",
      port: 8080,
    },
    plugins: [apiPlugin(), dyadComponentTagger(), react()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
