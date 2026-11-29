import { defineConfig, devices } from "@playwright/test";

// Outside the range devenv allocates dev server ports from (8100 upwards), so
// the tests never collide with a running worktree.
const PORT = 8199;

/**
 * End-to-end tests run in Chromium against the production build served by
 * `vite preview`, which Playwright builds and starts itself. Set E2E_BASE_URL
 * to test an app that is already running instead, e.g. the devenv dev server.
 *
 * Every test gets a fresh browser context and therefore an empty database.
 */
export default defineConfig({
  forbidOnly: !!process.env.CI,
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  reporter: process.env.CI ? "github" : "list",
  retries: process.env.CI ? 1 : 0,
  testDir: "./e2e",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: {
          command: `bun run build && bun run preview --port ${PORT}`,
          url: `http://127.0.0.1:${PORT}`,
        },
      }),
});
