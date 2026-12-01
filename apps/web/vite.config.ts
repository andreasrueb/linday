import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "fs";
import path from "path";
import { API_ORIGINS, contentSecurityPolicy } from "../desktop/src/security";

// The app's one version: the desktop package's, which the release is tagged with.
const { version } = JSON.parse(readFileSync(path.resolve(__dirname, "../desktop/package.json"), "utf8")) as {
  version: string;
};

// The build for the desktop upgrade test (`build:e2e-upgrade`) adds a test
// migration; every other build resolves the module to an empty list.
const testMigrations =
  process.env.VITE_LINDAY_E2E_UPGRADE === "1" ? "./src/data/testMigrations.e2e.ts" : "./src/data/testMigrations.ts";

// Loopback only, so the dev server is not reachable from the network;
// LINDAY_DEV_HOST overrides it (e.g. 0.0.0.0 to open it from another device).
const host = process.env.LINDAY_DEV_HOST || "127.0.0.1";

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\/data\/testMigrations$/, replacement: path.resolve(__dirname, testMigrations) },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  define: {
    "import.meta.env.VITE_LINDAY_VERSION": JSON.stringify(version),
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
