import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

/*
 * The invented data of the README's pictures and of `bun run demo`, entered through the UI into an
 * empty database with the browser's clock moved along, so the timers hold real time: a developer's
 * Monday and Tuesday (Tuesday at 16:55, a timer running), and the weeks of time before them with a
 * day of vacation. Every page given here must have had `page.clock.install` called.
 */

/** A moment in the picture's time zone (`timezoneId` in the config): "08:45", or "08:44:50" to the second. */
export const at = (day: string, time: string) => new Date(`${day}T${time.length === 5 ? `${time}:00` : time}+01:00`);
export const MONDAY = "2026-11-23";
export const TUESDAY = "2026-11-24";

export interface NewTask {
  readonly title: string;
  /** Left without one when `null`. */
  readonly estimate: string | null;
}

export const driver = (page: Page) => {
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const selected = palette.getByRole("option", { selected: true });

  /** Opens the palette on the actions of the task found by `title`. */
  const actionsOf = async (title: string) => {
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill(title);
    await expect(selected).toContainText(title);
    await page.keyboard.press("Tab");
  };

  /** A root command of the palette, such as "Pause timer". */
  const run = async (command: string) => {
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill(command);
    await expect(selected).toContainText(command);
    await page.keyboard.press("Enter");
    await expect(palette).toBeHidden();
  };

  return {
    /** Today's board, once it listens to the keyboard. */
    today: async () => {
      await page.goto("/today");
      await expect(page.getByRole("main").getByText("done by")).toBeVisible();
    },
    /** New tasks, planned for today or left in the backlog, then their estimates. */
    create: async (tasks: ReadonlyArray<NewTask>, where: "today" | "backlog") => {
      // Right after a load the shortcut may not listen yet.
      await expect(async () => {
        await page.keyboard.press("c");
        await expect(input).toBeVisible({ timeout: 1000 });
      }).toPass();
      for (const { title } of tasks) {
        await input.fill(title);
        await page.keyboard.press(where === "today" ? "ControlOrMeta+Enter" : "Enter");
        await expect(palette.getByRole("status")).toContainText(title);
      }
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();
      for (const { title, estimate } of tasks) {
        if (estimate === null) continue;
        await actionsOf(title);
        await input.fill("Set estimate");
        await page.keyboard.press("Enter");
        await input.fill(estimate);
        await expect(selected).toContainText(estimate);
        await page.keyboard.press("Enter");
        await expect(palette).toBeHidden();
      }
    },
    /** Starts the timer on a task; the one running before stops. */
    start: async (title: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await input.fill(title);
      await expect(selected).toContainText(title);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("link", { name: `Running timer: ${title}` })).toBeVisible();
    },
    /** Time on a task that ends now. */
    addTime: async (title: string, duration: string) => {
      await actionsOf(title);
      await input.fill("Add time");
      await page.keyboard.press("Enter");
      await input.fill(duration);
      await expect(selected).toContainText("ending now");
      await page.keyboard.press("Enter");
      await expect(palette).toBeHidden();
    },
    finish: () => run("Finish task"),
    pause: () => run("Pause timer"),
    /** Lets the clock run up to `time` on `day`; nothing when it is there already. */
    until: async (day: string, time: string) => {
      const now = await page.evaluate(() => Date.now());
      const wait = at(day, time).getTime() - now;
      if (wait > 0) await page.clock.runFor(wait);
    },
  };
};

/** Nothing focused and nothing hovered. */
export const settle = async (page: Page) => {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
};

/** Starts the balance on the day the clock shows, so the days after it count. */
export const startBalance = async (page: Page) => {
  const main = page.getByRole("main");
  await page.goto("/cycles");
  await main.getByRole("button", { name: "Balance", exact: true }).click();
  await main.getByText("Start fresh today").click();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toBeVisible();
};

/** The tasks waiting in the backlog. */
const BACKLOG: ReadonlyArray<NewTask> = [
  { title: "Speed up the search index", estimate: "1d" },
  { title: "Clean up unused feature flags", estimate: "2h" },
  { title: "Send payment reminders by email", estimate: "4h" },
];

/** The task the weeks before hold their time on. */
export const HISTORY_TASK = "Redesign checkout";

/** Each working day's time from Monday, November 2; the target is 8h. Tuesday the 10th stays empty: a day of vacation. */
export const HISTORY: ReadonlyArray<readonly [day: string, worked: string | null]> = [
  ["2026-11-02", "8h 30m"],
  ["2026-11-03", "8h 45m"],
  ["2026-11-04", "7h 40m"],
  ["2026-11-05", "9h"],
  ["2026-11-06", "5h 30m"],
  ["2026-11-09", "8h 15m"],
  ["2026-11-10", null],
  ["2026-11-11", "8h 40m"],
  ["2026-11-12", "7h 30m"],
  ["2026-11-13", "8h 20m"],
  ["2026-11-16", "7h 15m"],
  ["2026-11-17", "8h 30m"],
  ["2026-11-18", "9h 15m"],
  ["2026-11-19", "7h 45m"],
  ["2026-11-20", "7h"],
  ["2026-11-23", "9h 20m"],
];

/**
 * The weeks before: the time of each working day of `HISTORY` before `before`, added at its end on
 * one task (with an estimate of a day, or `null` for none); with the backlog when `backlog`.
 */
export const fillHistory = async (
  page: Page,
  options: { readonly before: string; readonly estimate: string | null; readonly backlog: boolean },
) => {
  const d = driver(page);
  await d.today();
  await d.create([{ title: HISTORY_TASK, estimate: options.estimate }, ...(options.backlog ? BACKLOG : [])], "backlog");
  for (const [day, worked] of HISTORY) {
    if (worked === null || day >= options.before) continue;
    await d.until(day, "18:00");
    await d.addTime(HISTORY_TASK, worked);
  }
};

/** The day of vacation in the weeks before, entered in Settings. */
export const addVacation = async (page: Page) => {
  const main = page.getByRole("main");
  await page.goto("/settings");
  await main.getByRole("button", { name: "Add time off" }).click();
  const form = main.getByRole("form", { name: "Time off" });
  await form.getByLabel("First day").fill("2026-11-10");
  await form.getByLabel("Last day").fill("2026-11-10");
  await form.getByLabel("Name").fill("Vacation");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("list", { name: "Entered time off" })).toContainText("Vacation");
};

/** Tuesday's two finishes the day's chart is about: one well under its estimate, one far over. */
export const UNDER = { title: "Rebuild the invoice export", estimate: "4h" };
export const OVER = { title: "Fix the flaky upload test", estimate: "1h" };
/** The task whose timer runs at the end of Tuesday's story. */
export const RUNNING = { title: "Update dependencies", estimate: "1h" };

/**
 * Monday and Tuesday, from Monday 08:30 (the clock must not be past it): on Monday three tasks, all
 * finished, ten minutes over the day's eight hours, which Tuesday's chart shows as the average of
 * the recent days. On Tuesday, with a backlog (when `backlog`), a task estimated at four hours is
 * done in two and a half, then one estimated at an hour takes four and a quarter, with lunch in the
 * middle of it, and a third runs from 16:30. It ends there, the timer running: the README's
 * picture shows 16:55.
 */
export const fillStoryDays = async (page: Page, options: { readonly backlog: boolean }) => {
  const d = driver(page);
  await d.until(MONDAY, "08:30");
  await d.today();
  await d.create(
    [
      { title: "Set up error tracking", estimate: "2h" },
      { title: "Fix the flaky checkout test", estimate: "1h" },
      { title: "Move settings to the new layout", estimate: "4h" },
    ],
    "today",
  );
  await d.start("Set up error tracking");
  await d.until(MONDAY, "10:45");
  await d.finish();
  await d.start("Fix the flaky checkout test");
  await d.until(MONDAY, "11:50");
  await d.finish();
  await d.until(MONDAY, "12:40");
  await d.start("Move settings to the new layout");
  await d.until(MONDAY, "17:30");
  await d.finish();

  await d.until(TUESDAY, "08:40");
  await d.today();
  await d.create([UNDER, OVER, RUNNING, { title: "Write release notes", estimate: "30m" }], "today");
  if (options.backlog) {
    await d.create([{ title: "Add keyboard shortcuts to the editor", estimate: "4h" }, ...BACKLOG], "backlog");
  }

  // The clock runs on while the script types, so a timer starts a moment after the time it is sent
  // at: the seconds given here keep every figure shown (7h 10m tracked, a 45m break, 25m on the
  // running timer) from falling a second short of its minute.
  await d.until(TUESDAY, "08:59:50");
  await d.start(UNDER.title);
  await d.until(TUESDAY, "11:30");
  await d.finish();
  await d.start(OVER.title);
  await d.until(TUESDAY, "12:29:50");
  await d.pause();
  await d.until(TUESDAY, "13:14:55");
  await d.start(OVER.title);
  await d.until(TUESDAY, "16:29:55");
  await d.finish();
  await d.start(RUNNING.title);
};
