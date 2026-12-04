import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The README's pictures, taken by `bun run screenshots` (see `screenshots.config.ts`). All of it is
// invented: a developer's Monday and Tuesday, entered through the UI into an empty database, with
// the browser's clock moved along so the timers hold real time. Review shows Tuesday at 16:55, Balance the same day at 14:30.

const picture = (name: string) => fileURLToPath(new URL(`../../../docs/${name}.png`, import.meta.url));

/** A moment in the picture's time zone (`timezoneId` in the config): "08:45", or "08:44:50" to the second. */
const at = (day: string, time: string) => new Date(`${day}T${time.length === 5 ? `${time}:00` : time}+01:00`);
const MONDAY = "2026-11-23";
const TUESDAY = "2026-11-24";

interface NewTask {
  readonly title: string;
  readonly estimate: string;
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

/** The two finishes the day's chart is about, named in the picture: one well under its estimate, one far over. */
const UNDER = { title: "Rebuild the invoice export", estimate: "4h", estimateMinutes: 240 };
const OVER = { title: "Fix the flaky upload test", estimate: "1h", estimateMinutes: 60 };
interface Finish {
  readonly title: string;
  readonly estimateMinutes: number;
}

/**
 * Names the lines of the open day's chart. The app draws none of this: the labels are added to the
 * chart's own SVG for the picture, placed and worded from the lines as drawn (their points, and
 * the minutes axis for the scale), so they follow the data and the layout.
 */
const labelChart = (page: Page, finishes: { readonly under: Finish; readonly over: Finish }) =>
  page
    .getByRole("main")
    .locator('svg[role="img"]')
    .first()
    .evaluate((svg, { under, over }) => {
      const NS = "http://www.w3.org/2000/svg";
      const TRACKED = "#5E6AD2";
      const EARNED = "#F59E0B";
      const plot = svg.querySelector(":scope > g");
      if (plot === null) throw new Error("the chart has no plot");
      const paths = [...plot.querySelectorAll(":scope > path")];
      const pointsOf = (path: Element | undefined) =>
        [...(path?.getAttribute("d") ?? "").matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({
          x: Number(m[1]),
          y: Number(m[2]),
        }));
      const drawn = (stroke: string, dashed: boolean) =>
        pointsOf(
          paths.find((path) => path.getAttribute("stroke") === stroke && path.hasAttribute("stroke-dasharray") === dashed),
        );
      const tracked = drawn(TRACKED, false);
      const earned = drawn(EARNED, false);
      const average = drawn(TRACKED, true);
      const trackedEnd = tracked.at(-1);
      const earnedEnd = earned.at(-1);
      if (trackedEnd === undefined || earnedEnd === undefined) throw new Error("the chart has no lines to name");

      // The minutes axis: its labels sit 3 below their tick, "0h" at the bottom and the highest at the top.
      const ticks = [...plot.querySelectorAll('text[text-anchor="end"]')]
        .map((text) => ({ minutes: Number.parseInt(text.textContent ?? "", 10) * 60, y: Number(text.getAttribute("y")) - 3 }))
        .sort((a, b) => a.minutes - b.minutes);
      const zero = ticks[0];
      const top = ticks.at(-1);
      if (zero === undefined || top === undefined || top.minutes === zero.minutes)
        throw new Error("the chart has no minutes axis");
      const minutesPerPixel = (top.minutes - zero.minutes) / (zero.y - top.y);
      const minutesAt = (y: number) => Math.round((zero.y - y) * minutesPerPixel);
      const duration = (minutes: number) => {
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        return hours === 0 ? `${rest}m` : rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
      };

      const layer = document.createElementNS(NS, "g");
      layer.setAttribute("font-family", "Inter, system-ui, sans-serif");
      layer.setAttribute("font-size", "11");
      layer.setAttribute("font-weight", "500");
      const text = (at: { x: number; y: number }, fill: string, anchor: "start" | "end", ...lines: ReadonlyArray<string>) => {
        const element = document.createElementNS(NS, "text");
        element.setAttribute("x", String(at.x));
        element.setAttribute("y", String(at.y));
        element.setAttribute("fill", fill);
        element.setAttribute("text-anchor", anchor);
        // A white edge keeps it readable where it crosses a line.
        element.setAttribute("stroke", "#FFFFFF");
        element.setAttribute("stroke-width", "3");
        element.setAttribute("stroke-linejoin", "round");
        element.setAttribute("paint-order", "stroke");
        lines.forEach((line, i) => {
          const span = document.createElementNS(NS, "tspan");
          span.setAttribute("x", String(at.x));
          span.setAttribute("dy", i === 0 ? "0" : "13");
          span.textContent = line;
          element.append(span);
        });
        layer.append(element);
      };
      const stroke = (d: string, color: string) => {
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", color);
        path.setAttribute("stroke-width", "1");
        layer.append(path);
      };

      // Where the two lines end, right of the time now: their names and values, and the gap between them.
      // Each sits level with its dot; dots close together push their names apart to make room.
      const NEUTRAL = "#3F3F46";
      const LINE = 15;
      const right = Math.max(trackedEnd.x, earnedEnd.x) + 9;
      const upper = Math.min(trackedEnd.y, earnedEnd.y);
      const lower = Math.max(trackedEnd.y, earnedEnd.y);
      const middle = (upper + lower) / 2;
      const gap = minutesAt(trackedEnd.y) - minutesAt(earnedEnd.y);
      const hasGap = Math.abs(gap) >= 5;
      const room = hasGap ? LINE : LINE / 2;
      const trackedAbove = trackedEnd.y <= earnedEnd.y;
      const name = (above: boolean, label: string, color: string) =>
        text(
          { x: right + 8, y: (above ? Math.min(upper, middle - room) : Math.max(lower, middle + room)) + 4 },
          color,
          "start",
          label,
        );
      name(trackedAbove, `Tracked ${duration(minutesAt(trackedEnd.y))}`, TRACKED);
      name(!trackedAbove, `Estimates earned ${duration(minutesAt(earnedEnd.y))}`, EARNED);
      if (hasGap) {
        stroke(`M${right - 3},${upper}H${right}V${lower}H${right - 3}`, NEUTRAL);
        text(
          { x: right + 8, y: middle + 4 },
          NEUTRAL,
          "start",
          `${duration(Math.abs(gap))} ${gap > 0 ? "over" : "under"} the estimates`,
        );
      }

      // The two finishes that moved the estimates line most, where it goes straight up or down: the
      // furthest step up (a task done under its estimate) and the furthest drop (one that ran over).
      // Each is named above the step's upper end, to its left, where no line runs.
      interface Step {
        readonly x: number;
        readonly from: number;
        readonly to: number;
      }
      let up: Step | undefined;
      let down: Step | undefined;
      earned.forEach((point, i) => {
        const before = earned[i - 1];
        if (before === undefined || Math.abs(before.x - point.x) > 0.01) return;
        const step = { x: point.x, from: before.y, to: point.y };
        if (point.y < before.y && (up === undefined || before.y - point.y > up.from - up.to)) up = step;
        if (point.y > before.y && (down === undefined || point.y - before.y > down.to - down.from)) down = step;
      });
      const finished = (step: Step | undefined, task: { readonly title: string; readonly estimateMinutes: number }) => {
        if (step === undefined) return;
        // The line moved by the estimate less the time taken.
        const took = task.estimateMinutes - (minutesAt(step.to) - minutesAt(step.from));
        text(
          { x: step.x - 5, y: Math.min(step.from, step.to) - 21 },
          NEUTRAL,
          "end",
          `${task.title}:`,
          `estimated ${duration(task.estimateMinutes)}, took ${duration(took)}`,
        );
      };
      finished(up, under);
      finished(down, over);

      // The dashed line of the recent days, named above where it levels off.
      const last = average.at(-1);
      const level = average.find((point) => last !== undefined && point.y - last.y < 0.5);
      if (level !== undefined) text({ x: level.x + 10, y: level.y - 8 }, TRACKED, "start", "Average of recent days");

      plot.append(layer);
    }, finishes);

test("Review", async ({ page }) => {
  const d = driver(page);
  const main = page.getByRole("main");
  await page.clock.install({ time: at(MONDAY, "08:30") });

  // The balance starts on Monday, so Tuesday has a day behind it.
  await page.goto("/cycles");
  await main.getByText("Start fresh today").click();
  await main.getByRole("button", { name: "Start balance" }).click();
  await expect(main.getByLabel("Balance", { exact: true })).toBeVisible();

  // Monday: three tasks, all finished, ten minutes over the day's eight hours. Tuesday's chart
  // shows it as the average of the recent days.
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

  // Tuesday, with a backlog behind it.
  await d.until(TUESDAY, "08:40");
  await d.today();
  await d.create(
    [UNDER, OVER, { title: "Update dependencies", estimate: "1h" }, { title: "Write release notes", estimate: "30m" }],
    "today",
  );
  await d.create(
    [
      { title: "Add keyboard shortcuts to the editor", estimate: "4h" },
      { title: "Speed up the search index", estimate: "1d" },
      { title: "Clean up unused feature flags", estimate: "2h" },
      { title: "Send payment reminders by email", estimate: "4h" },
    ],
    "backlog",
  );

  // The day's story: a task estimated at four hours is done in two and a half, then one estimated
  // at an hour takes four and a quarter, with lunch in the middle of it, and a third runs at 16:55.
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
  await d.start("Update dependencies");
  await page.clock.pauseAt(at(TUESDAY, "16:55"));

  await page.goto("/cycles");
  await page.getByRole("button", { name: "Days", exact: true }).click();
  await expect(main.getByText("Current", { exact: true })).toBeVisible();
  await expect(main.locator('svg[role="img"]').first()).toBeVisible();
  await settle(page);
  await labelChart(page, { under: UNDER, over: OVER });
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
