import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The README's pictures, taken by `bun run screenshots` (see `screenshots.config.ts`). All of it is
// invented: a developer's Monday and Tuesday, entered through the UI into an empty database, with
// the browser's clock moved along so the timers hold real time. The pictures show Tuesday at 14:30.

const picture = (name: string) => fileURLToPath(new URL(`../../../docs/${name}.png`, import.meta.url));

/** A moment in the picture's time zone (`timezoneId` in the config). */
const at = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`);
const MONDAY = "2026-11-23";
const TUESDAY = "2026-11-24";

interface NewTask {
  readonly title: string;
  readonly estimate: string;
  readonly labels?: ReadonlyArray<string>;
}

const driver = (page: Page) => {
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
    /** New tasks, planned for today or left in the backlog, then their estimates and labels. */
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
      for (const { title, estimate, labels = [] } of tasks) {
        await actionsOf(title);
        await input.fill("Set estimate");
        await page.keyboard.press("Enter");
        await input.fill(estimate);
        await expect(selected).toContainText(estimate);
        await page.keyboard.press("Enter");
        await expect(palette).toBeHidden();
        if (labels.length === 0) continue;
        await actionsOf(title);
        await input.fill("Set label");
        await page.keyboard.press("Enter");
        for (const label of labels) {
          await input.fill(label);
          await expect(selected).toContainText(label);
          await page.keyboard.press("Enter");
          await expect(selected.getByRole("img", { name: "current" })).toBeVisible();
        }
        // Back a page at a time until it closes.
        await expect(async () => {
          await page.keyboard.press("Escape");
          await expect(palette).toBeHidden({ timeout: 500 });
        }).toPass();
      }
    },
    /** A label is made on a task's page; the palette then offers it for every task. */
    makeLabel: async (title: string, label: string, color: number) => {
      const main = page.getByRole("main");
      await main.getByText(title).click();
      await expect(page).toHaveURL(/\/todo\//);
      await main.getByRole("button", { name: /Add label|\d labels?/ }).click();
      const name = page.getByPlaceholder("New label...");
      await name.fill(label);
      await name.locator("xpath=../following-sibling::div").getByRole("button").nth(color).click();
      await name.press("Enter");
      await expect(main.getByRole("button", { name: /\d labels?/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(name).toBeHidden();
      await main.getByRole("button", { name: "Back", exact: true }).click();
      await expect(page).toHaveURL(/\/today$/);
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
    /** Lets the clock run up to `time` on `day`. */
    until: async (day: string, time: string) => {
      const now = await page.evaluate(() => Date.now());
      await page.clock.runFor(at(day, time).getTime() - now);
    },
  };
};

/** Nothing focused and nothing hovered. */
const settle = async (page: Page) => {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
};

test("Today and Review", async ({ page }) => {
  const d = driver(page);
  const main = page.getByRole("main");
  await page.clock.install({ time: at(MONDAY, "08:30") });

  // The balance starts on Monday, so Tuesday's picture has one day in it.
  await page.goto("/cycles");
  await main.getByText("Start fresh today").click();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toBeVisible();

  // Monday: three tasks, all finished, ten minutes over the day's eight hours.
  await d.today();
  await d.create(
    [
      { title: "Set up error tracking", estimate: "2h" },
      { title: "Fix the flaky checkout test", estimate: "1h" },
      { title: "Move settings to the new layout", estimate: "4h" },
    ],
    "today",
  );
  await d.makeLabel("Set up error tracking", "backend", 0);
  await d.makeLabel("Fix the flaky checkout test", "billing", 2);
  await d.makeLabel("Move settings to the new layout", "frontend", 4);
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

  // Tuesday, with a backlog behind it.
  await d.until(TUESDAY, "08:25");
  await d.today();
  await d.create(
    [
      { title: "Fix the login redirect", estimate: "1h", labels: ["frontend"] },
      { title: "Review the onboarding copy", estimate: "30m" },
      { title: "Export invoices as CSV", estimate: "3h", labels: ["billing", "backend"] },
      { title: "Add a dark mode toggle", estimate: "2h", labels: ["frontend"] },
      { title: "Update dependencies", estimate: "1h" },
      { title: "Write release notes", estimate: "30m" },
    ],
    "today",
  );
  await d.create(
    [
      { title: "Add keyboard shortcuts to the editor", estimate: "4h", labels: ["frontend"] },
      { title: "Speed up the search index", estimate: "1d", labels: ["backend"] },
      { title: "Clean up unused feature flags", estimate: "2h" },
      { title: "Send payment reminders by email", estimate: "4h", labels: ["billing"] },
    ],
    "backlog",
  );

  await d.until(TUESDAY, "08:30");
  await d.start("Fix the login redirect");
  await d.until(TUESDAY, "09:50");
  await d.finish();
  await d.start("Review the onboarding copy");
  await d.until(TUESDAY, "10:15");
  await d.finish();
  await d.until(TUESDAY, "10:20");
  await d.start("Export invoices as CSV");
  await d.until(TUESDAY, "12:40");
  await d.pause();
  await d.until(TUESDAY, "13:20");
  await d.start("Add a dark mode toggle");
  await page.clock.pauseAt(at(TUESDAY, "14:30"));

  await d.today();
  await expect(main.getByText("Add a dark mode toggle")).toBeVisible();
  await expect(page.getByRole("link", { name: "Running timer: Add a dark mode toggle" })).toBeVisible();
  await settle(page);
  // Only the part with content: the rest of the window is empty below the cards.
  await page.screenshot({ path: picture("today"), clip: { x: 0, y: 0, width: 1280, height: 450 } });

  await page.goto("/cycles");
  await page.getByRole("button", { name: "Days", exact: true }).click();
  await expect(main.getByText("Current", { exact: true })).toBeVisible();
  await settle(page);
  await page.screenshot({ path: picture("review"), clip: { x: 0, y: 0, width: 1280, height: 460 } });
});

// The balance needs weeks behind it, which would crowd the other two pictures: its own database,
// with the time of each working day since Monday, November 2 added at the end of that day.
test("Balance", async ({ page }) => {
  const d = driver(page);
  const main = page.getByRole("main");
  const task = "Redesign checkout";
  /** Each working day's time; the target is 8h. Tuesday the 10th stays empty: a day of vacation. */
  const days: ReadonlyArray<readonly [day: string, worked: string | null]> = [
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
  await page.clock.install({ time: at("2026-11-02", "08:30") });

  await page.goto("/cycles");
  await main.getByText("Start fresh today").click();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toBeVisible();

  await d.today();
  await d.create(
    [
      { title: task, estimate: "1d" },
      { title: "Speed up the search index", estimate: "1d" },
      { title: "Clean up unused feature flags", estimate: "2h" },
      { title: "Send payment reminders by email", estimate: "4h" },
    ],
    "backlog",
  );
  for (const [day, worked] of days) {
    if (worked === null) continue;
    await d.until(day, "18:00");
    await d.addTime(task, worked);
  }
  // Today's hours so far, which the balance only names: the day counts once it is over.
  await d.until(TUESDAY, "14:29");
  await d.addTime(task, "5h 10m");
  await page.clock.pauseAt(at(TUESDAY, "14:30"));

  await page.goto("/settings");
  await main.getByRole("button", { name: "Add time off" }).click();
  const form = main.getByRole("form", { name: "Time off" });
  await form.getByLabel("First day").fill("2026-11-10");
  await form.getByLabel("Last day").fill("2026-11-10");
  await form.getByLabel("Name").fill("Vacation");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("list", { name: "Entered time off" })).toContainText("Vacation");

  await page.goto("/cycles");
  await expect(main.getByRole("region", { name: "Balance over time" })).toBeVisible();
  await settle(page);
  await page.screenshot({ path: picture("balance"), clip: { x: 0, y: 0, width: 1280, height: 680 } });
});
