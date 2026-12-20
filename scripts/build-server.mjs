import { build } from "esbuild";

/**
 * Bundles the production server entry (server/index.ts) into ./server.js — the
 * entry file Hostinger's Web App runner expects. Packages stay external so
 * they are resolved from node_modules at runtime (dependencies, not a bundle).
 */
await build({
  entryPoints: ["server/index.ts"],
  outfile: "server.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  logLevel: "info",
});
