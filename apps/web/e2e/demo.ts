import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, test } from "@playwright/test";
import { expect } from "./fixtures";
import {
  addVacation,
  at,
  driver,
  fillHistory,
  fillStoryDays,
  MONDAY,
  OVER,
  RUNNING,
  startBalance,
  TUESDAY,
  UNDER,
} from "./story";

/*
 * `bun run demo`: fills an empty database in a throwaway browser profile with the invented data of
 * the README's pictures, all in one database (the weeks since November 2 with a day of vacation,
 * then Monday and Tuesday's story), and opens it in a Chromium window at Tuesday 16:55, the clock
 * running on from there. The profile is removed when the window closes; the app's own data is
 * never touched. `LINDAY_DEMO_CHECK=1` fills, checks that the data shows after a restart, and
 * exits, all without a window.
 */

const CHECK = process.env.LINDAY_DEMO_CHECK === "1";

const open = (profile: string, baseURL: string, headless: boolean) =>
  // The full Chromium in both modes, so the profile written headless opens in the window.
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless,
    baseURL,
    locale: "en-US",
    timezoneId: "Europe/Zurich",
    colorScheme: "light",
    viewport: headless ? { width: 1280, height: 800 } : null,
  });

/** Collects what the page throws or logs as an error, as the browser suite fails on it (`fixtures.ts`). */
const errorsOf = (context: BrowserContext) => {
  const errors: string[] = [];
  context.on("weberror", (error) => errors.push(error.error().stack ?? error.error().message));
  context.on("console", (message) => {
    // The full Chromium asks for a favicon the app does not have; that is the browser, not the app.
    if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) {
      errors.push(`${message.location().url}: ${message.text()}`);
    }
  });
  return errors;
};

test("demo", async ({ baseURL }) => {
  if (baseURL === undefined) throw new Error("the demo needs its server");
  const profile = await mkdtemp(join(tmpdir(), "linday-demo-"));
  try {
    const filling = await open(profile, baseURL, true);
    const fillErrors = errorsOf(filling);
    const page = filling.pages()[0] ?? (await filling.newPage());
    await page.clock.install({ time: at("2026-11-02", "08:30") });
    await startBalance(page);
    await fillHistory(page, { before: MONDAY, estimate: null, backlog: false });
    await addVacation(page);
    await fillStoryDays(page, { backlog: true });
    await driver(page).until(TUESDAY, "16:55");
    await filling.close();
    expect(fillErrors, "uncaught exceptions and console errors while filling").toEqual([]);

    // Opened again from the profile, at the story's end with the time running on.
    const context = await open(profile, baseURL, CHECK);
    const errors = errorsOf(context);
    const shown = context.pages()[0] ?? (await context.newPage());
    await context.clock.install({ time: at(TUESDAY, "16:55") });
    await context.clock.resume();
    await shown.goto("/cycles");
    if (CHECK) {
      const main = shown.getByRole("main");
      // Review opens on the days.
      const tasks = main.getByRole("list", { name: "Tasks" }).first();
      for (const title of [UNDER.title, OVER.title, RUNNING.title]) {
        await expect(tasks.getByRole("listitem", { name: title })).toBeVisible();
      }
      await expect(main.getByText("Yesterday", { exact: true })).toBeVisible();
      await main.getByRole("button", { name: "Balance", exact: true }).click();
      await expect(main.getByRole("region", { name: "Balance over time" })).toBeVisible();
      await context.close();
      expect(errors, "uncaught exceptions and console errors").toEqual([]);
      process.stdout.write("\nlinday demo check passed: the invented data fills and shows after a restart.\n");
      return;
    }
    process.stdout.write(
      `\nlinday demo with invented data at ${baseURL}, in a throwaway browser profile: close the window or press Ctrl+C to stop.\n`,
    );
    await new Promise<void>((resolve) => context.on("close", () => resolve()));
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
