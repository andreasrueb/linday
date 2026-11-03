import { defineConfig } from "@playwright/test";

/**
 * Electron tests launch the built app (`bun run build` first, which
 * `bun run test:e2e` does), or the packaged app at E2E_PACKAGED_APP, e.g.
 * release/mac-arm64/Linday.app/Contents/MacOS/Linday. Each test gets its own
 * data directory and with it an empty database.
 */
export default defineConfig({
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  retries: process.env.CI ? 1 : 0,
  testDir: "./e2e",
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
