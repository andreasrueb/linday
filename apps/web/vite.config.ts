import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    // devenv allocates PORT per worktree.
    port: Number(process.env.PORT) || 8100,
    strictPort: true,
    watch: {
      ignored: ["**/.devenv/**"],
    },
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
