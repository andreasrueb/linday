import { defineConfig, devices } from "@playwright/test";

// Beside the browser suite's port (8199), so both can run at once.
const PORT = 8198;

/**
 * Takes the README's pictures (`bun run screenshots`): `screenshots.ts` fills an empty database
 * through the UI of the production build, in headless Chromium, and writes `docs/*.png`. It is no
 * test: the browser suite's config only picks up `*.spec.ts`, so `bun run test:e2e` never runs it.
 */
export default defineConfig({
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        colorScheme: "light",
        deviceScaleFactor: 2,
        locale: "en-US",
        // The same picture wherever it is taken.
        timezoneId: "Europe/Zurich",
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  reporter: "list",
  testDir: ".",
  testMatch: "screenshots.ts",
  timeout: 120_000,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `bun run build && bun run preview --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
  },
});
