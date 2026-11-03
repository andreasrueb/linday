import path from "node:path";
import { _electron, type ElectronApplication, expect, type Page, test as base } from "@playwright/test";

const MAIN = path.resolve(import.meta.dirname, "../dist/main.js");
/** Set E2E_PACKAGED_APP to an app's executable to test a packaged build instead. */
const PACKAGED_APP = process.env.E2E_PACKAGED_APP;

/** The running app: its main process, its window, and its menu bar item. */
export interface Desktop {
  readonly app: ElectronApplication;
  readonly window: Page;
  /** The text next to the menu bar icon. */
  trayTitle(): Promise<string>;
  /** Clicks a menu bar menu item by id ("pause", "open"). */
  clickTray(id: string): Promise<void>;
}

/**
 * The environment for Electron. A shell started from an Electron app (an
 * editor, a terminal) may set ELECTRON_RUN_AS_NODE, which would start plain Node.
 */
export function electronEnv(): Record<string, string | undefined> {
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  return env;
}

/** What the main process exposes when started with LINDAY_E2E=1 (main.ts). */
interface TestGlobals {
  readonly lindayTray: { title(): string; click(id: string): void };
}

/**
 * Electron tests launch the app with `launchDesktop`, any number of times,
 * on one data directory per test. A test fails if a window throws or logs a
 * console error; the app is closed at the end.
 */
export const test = base.extend<{ launchDesktop: () => Promise<Desktop> }>({
  launchDesktop: async ({}, use, testInfo) => {
    const userData = testInfo.outputPath("user-data");
    const errors: string[] = [];
    const running: ElectronApplication[] = [];

    await use(async () => {
      const app = await _electron.launch({
        ...(PACKAGED_APP ? { executablePath: PACKAGED_APP } : { args: [MAIN] }),
        env: { ...electronEnv(), LINDAY_USER_DATA: userData, LINDAY_E2E: "1" },
      });
      running.push(app);
      const window = await app.firstWindow();
      window.on("pageerror", (error) => errors.push(error.stack ?? error.message));
      window.on("console", (message) => {
        if (message.type() === "error") errors.push(`${message.location().url}: ${message.text()}`);
      });
      return {
        app,
        window,
        trayTitle: () => app.evaluate(() => (globalThis as unknown as TestGlobals).lindayTray.title()),
        clickTray: (id) => app.evaluate((_, itemId) => (globalThis as unknown as TestGlobals).lindayTray.click(itemId), id),
      };
    });

    // `close` does nothing for an app the test already quit.
    for (const app of running) await app.close();
    expect(errors, "uncaught exceptions and console errors").toEqual([]);
  },
});

export { expect };
