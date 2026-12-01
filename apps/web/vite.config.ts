import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { API_ORIGINS, contentSecurityPolicy } from "../desktop/src/security";

// Loopback only, so the dev server is not reachable from the network;
// LINDAY_DEV_HOST overrides it (e.g. 0.0.0.0 to open it from another device).
const host = process.env.LINDAY_DEV_HOST || "127.0.0.1";

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host,
    // devenv allocates PORT per worktree.
    port: Number(process.env.PORT) || 8100,
    strictPort: true,
    watch: {
      ignored: ["**/.devenv/**"],
    },
  },
  // The production build is previewed (and so tested in the browser suite)
  // under the policy the desktop app sends with it.
  preview: {
    host,
    headers: { "Content-Security-Policy": contentSecurityPolicy(API_ORIGINS) },
  },
  build: {
    target: "esnext",
  },
  // The SQLite worker (src/data/db.worker.ts) is an ES module, and wa-sqlite
  // finds its .wasm next to its own file, which pre-bundling would break.
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["@effect/wa-sqlite", "@effect/sql-sqlite-wasm"],
  },
});
