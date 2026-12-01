import path from "node:path";
import {
  _electron,
  type BrowserContext,
  type ElectronApplication,
  expect,
  type Page,
  test as base,
} from "@playwright/test";

const MAIN = path.resolve(import.meta.dirname, "../dist/main.js");
/**
 * Set E2E_PACKAGED_APP to an app's executable to test a packaged build
 * instead: one built with the test hooks (`bun run package:test`).
 */
const PACKAGED_APP = process.env.E2E_PACKAGED_APP;

/** The running app: its main process, its window, and its menu bar item. */
export interface Desktop {
  readonly app: ElectronApplication;
  readonly window: Page;
  /** The data directory, the same for every launch in a test. */
  readonly userData: string;
  /** The text next to the menu bar icon. */
  trayTitle(): Promise<string>;
  /** Clicks a menu bar menu item by id ("pause", "continue", "open"). */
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

/** What the main process exposes in the test build (`LINDAY_TEST_HOOKS` in main.ts). */
interface TestGlobals {
  readonly lindayTray?: { title(): string; click(id: string): void };
}

/** Whether the app under test is a test build; checked at each launch. */
const hasTestHooks = () => (globalThis as unknown as TestGlobals).lindayTray !== undefined;

export interface LaunchOptions {
  /** Runs before the window loads, e.g. to route its requests. */
  readonly beforeWindow?: (context: BrowserContext) => Promise<void>;
  /** Console errors the test causes on purpose, such as a refused request it answers with 403. */
  readonly expectedConsoleErrors?: RegExp;
  /** Another data directory than the test's own, e.g. a second, fresh one. */
  readonly userData?: string;
  /** Another web build to serve at the app's origin (not with a packaged app), e.g. `UPGRADE_RENDERER`. */
  readonly renderer?: string;
}

/** The web build with one more migration than this release (`bun run build:e2e-upgrade`). */
export const UPGRADE_RENDERER = path.resolve(import.meta.dirname, "../dist/renderer-upgrade");

/** Whether the tests run a packaged app, which serves only its own web build. */
export const TESTING_PACKAGED_APP = PACKAGED_APP !== undefined;

/**
 * Electron tests launch the app with `launchDesktop`, any number of times,
 * on one data directory per test. A test fails if a window throws or logs a
 * console error; the app is closed at the end.
 */
export const test = base.extend<{ launchDesktop: (options?: LaunchOptions) => Promise<Desktop> }>({
  launchDesktop: async ({}, use, testInfo) => {
    const userData = testInfo.outputPath("user-data");
    const errors: string[] = [];
    const running: ElectronApplication[] = [];

    await use(async (options = {}) => {
      // The mock keychain keeps the tests out of the login Keychain and its
      // prompts; `safeStorage` still encrypts, with a fixed test key.
      const args = ["--use-mock-keychain"];
      const app = await _electron.launch({
        ...(PACKAGED_APP ? { executablePath: PACKAGED_APP, args } : { args: [MAIN, ...args] }),
        env: {
          ...electronEnv(),
          LINDAY_USER_DATA: options.userData ?? userData,
          ...(options.renderer ? { LINDAY_E2E_RENDERER: options.renderer } : {}),
        },
      });
      running.push(app);
      await options.beforeWindow?.(app.context());
      const window = await app.firstWindow();
      window.on("pageerror", (error) => errors.push(error.stack ?? error.message));
      window.on("console", (message) => {
        const text = `${message.location().url}: ${message.text()}`;
        if (message.type() === "error" && !options.expectedConsoleErrors?.test(text)) errors.push(text);
      });
      // The hooks are set up with the menu bar item, right after the window.
      await expect
        .poll(() => app.evaluate(hasTestHooks), {
          message: "The app has no test hooks: build it with `bun run build:test` or `bun run package:test`.",
        })
        .toBe(true);
      return {
        app,
        window,
        userData: options.userData ?? userData,
        trayTitle: () => app.evaluate(() => (globalThis as unknown as TestGlobals).lindayTray!.title()),
        clickTray: (id) => app.evaluate((_, itemId) => (globalThis as unknown as TestGlobals).lindayTray!.click(itemId), id),
      };
    });

    // `close` does nothing for an app the test already quit.
    for (const app of running) await app.close();
    expect(errors, "uncaught exceptions and console errors").toEqual([]);
  },
});

export { expect };
