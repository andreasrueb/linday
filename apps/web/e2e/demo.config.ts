import { defineConfig } from "@playwright/test";

// Beside the browser suite's port (8199) and the pictures' (8198), so all of them can run at once.
const PORT = 8197;

/**
 * `bun run demo`: the production build with the invented data of the README's pictures, in a
 * Chromium window of its own to click around in (`demo.ts`). It is no test: the browser suite's
 * config only picks up `*.spec.ts`.
 */
export default defineConfig({
  reporter: "dot",
  testDir: ".",
  testMatch: "demo.ts",
  // The window stays open until it is closed.
  timeout: 0,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `bun run build && bun run preview --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    stdout: "ignore",
  },
});
