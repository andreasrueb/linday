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
    port: 8100,
    strictPort: true,
    allowedHosts: ["linday.internal"],
    hmr: {
      host: "linday.internal",
      protocol: "wss",
      clientPort: 443,
    },
    watch: {
      ignored: ["**/.devenv/**"],
    },
  },
  build: {
    target: "esnext",
  },
});
