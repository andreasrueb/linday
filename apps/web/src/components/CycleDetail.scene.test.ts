import { test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { ChartEntry, ChartRunning, DayStat } from "@/data/Reads";
import { TrackWidth } from "../ui/trackWidth";
import { CycleDetailNoDeps } from "./CycleDetail";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const DAY = "2026-11-24";
/** A time on the day in the zone the tests run in, as the chart reads it. */
const at = (hhmm: string) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(`${DAY}T${hhmm}`, { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true }),
  );

const entry = (
  taskId: string,
  title: string,
  from: string,
  to: string,
  task: { readonly estimate?: number; readonly done?: boolean } = {},
): ChartEntry => ({
  id: `${taskId}-${from}`,
  taskId,
  day: DAY,
  startedAtMs: at(from),
  endedAtMs: at(to),
  durationMs: at(to) - at(from),
  source: "timer",
  title,
  estimateMinutes: task.estimate ?? null,
  doneDay: task.done === true ? DAY : null,
  trackedBeforeMs: 0,
});

const stat = (trackedMinutes: number, completedTasks: number): DayStat => ({
  day: DAY,
  plannedTasks: 4,
  plannedMinutes: 0,
  workedTasks: 3,
  trackedMs: trackedMinutes * 60_000,
  completedTasks,
});

/**
 * The README's day: a 4h task done in 2h 30m, a 1h task that took 4h 15m
 * around lunch, and a 1h task running for 25 minutes at 16:55.
 */
const story = {
  entries: [
    entry("under", "Rebuild the invoice export", "09:00", "11:30", { estimate: 240, done: true }),
    entry("over", "Fix the flaky upload test", "11:30", "12:30", { estimate: 60, done: true }),
    entry("over", "Fix the flaky upload test", "13:15", "16:30", { estimate: 60, done: true }),
  ],
  running: {
    taskId: "deps",
    title: "Update dependencies",
    runningSinceMs: at("16:30"),
    estimateMinutes: 60,
    trackedBeforeMs: 0,
  } satisfies ChartRunning,
};

const open = (
  chart: { readonly entries: ReadonlyArray<ChartEntry>; readonly running: ChartRunning | null },
  options: { readonly stat: DayStat; readonly now?: string; readonly recent?: ReadonlyArray<ChartEntry> },
) =>
  Effect.map(HtmlScene.make(CycleDetailNoDeps, { stat: options.stat, today: DAY }), (s) => {
    const loaded = s
      .loaded("chart", chart)
      .loaded("recent", options.recent ?? [])
      .loaded("schedules", [])
      .loaded("now", at(options.now ?? "16:55"));
    // A day without time has no chart to measure.
    return chart.entries.length === 0 ? loaded : loaded.mounted(TrackWidth, 800);
  });

const row = (title: string) => HtmlLocator.role("listitem", { name: title });
const panel = (label: string) => HtmlLocator.role("group", { name: label });

test("scene: a day with estimates shows each task against its estimate, the day's result, the legend and the lines named", () =>
  run(
    Effect.gen(function* () {
      const s = yield* open(story, { stat: stat(405, 2) });
      // Bugs caught: an overrun counted only at its finish, a running task within its estimate
      // compared as under, signs instead of words beside the chart.
      s.expect(row("Rebuild the invoice export"))
        .toHaveText("Rebuild the invoice export2h 30m / 4h−1h 30m")
        .expect(row("Fix the flaky upload test"))
        .toHaveText("Fix the flaky upload test4h 15m / 1h+3h 15m")
        .expect(row("Update dependencies"))
        .toHaveText("Update dependencies25m / 1hRunning")
        .expect(panel("Against estimates"))
        .toHaveText("1h 45mover estimate6h 45m tracked on 5h of estimates")
        .expect(panel("Under estimate"))
        .toHaveText("Under estimate1 · 1h 30m")
        .expect(panel("Over estimate"))
        .toHaveText("Over estimate1 · 3h 15m")
        .expect(panel("Breaks"))
        .toHaveText("Breaks45m")
        .expect(panel("Tracked"))
        .toHaveText("Tracked7h 10m of 8h")
        .expect(HtmlLocator.role("list", { name: "Legend" }))
        .toHaveText("TrackedOver estimateEstimated progress")
        // The lines' ends: 7h 10m tracked, 5h 25m of estimates used (4h, 1h and the running 25m).
        .expect(Locator.text("Tracked 7h 10m", { exact: true }))
        .toExist()
        .expect(Locator.text("1h 45m over estimate", { exact: true }))
        .toExist()
        .expect(Locator.text("Estimated 5h 25m", { exact: true }))
        .toExist()
        // The early-finish jump: named on the plot and linked to its task with the full explanation.
        .expect(Locator.text("1h 30m under estimate", { exact: true }))
        .toExist()
        .expect(HtmlLocator.role("link", { name: "Rebuild the invoice export finished 1h 30m under its 4h estimate" }))
        .toHaveAttribute("href", "/todo/under");
    }),
  ));

const block = (name: string) => HtmlLocator.role("link", { name });

test("scene: the ribbon under the chart shows each piece of the day on the clock, the 1h task within and then over, and the break", () =>
  run(
    Effect.gen(function* () {
      const s = yield* open(story, { stat: stat(405, 2) });
      const ribbon = HtmlLocator.role("list", { name: "Work through the day" });
      // Bugs caught: the 1h task in one colour all afternoon, "over" missing from its text,
      // the break left out, the running piece not ending now.
      s.expect(Locator.inside(ribbon, HtmlLocator.role("listitem")))
        .toHaveCount(5)
        .expect(block("Rebuild the invoice export, 09:00 to 11:30"))
        .toHaveText("Rebuild the invoice export")
        .expect(block("Fix the flaky upload test, 11:30 to 12:30"))
        .toHaveText("Fix the flaky upload test")
        .expect(HtmlLocator.role("img", { name: "Break, 12:30 to 13:15" }))
        .toHaveText("Break")
        .expect(block("Fix the flaky upload test, over estimate, 13:15 to 16:30"))
        .toHaveText("Fix the flaky upload test · over")
        .expect(block("Fix the flaky upload test, over estimate, 13:15 to 16:30"))
        .toHaveAttribute("title", "Fix the flaky upload test, over estimate, 13:15 to 16:30")
        .expect(block("Update dependencies, 16:30 to 16:55"))
        .toHaveAttribute("href", "/todo/deps");
    }),
  ));

test("scene: a day without estimates has nothing to compare and its lines run together", () =>
  run(
    Effect.gen(function* () {
      const s = yield* open(
        { entries: [entry("a", "Answer support mail", "09:00", "10:30", { done: true })], running: null },
        { stat: stat(90, 1), now: "17:00" },
      );
      s.expect(row("Answer support mail"))
        .toHaveText("Answer support mail1h 30mno estimate")
        .expect(panel("Against estimates"))
        .toBeAbsent()
        .expect(Locator.text("No estimates to compare", { exact: true }))
        .toExist()
        .expect(panel("Under estimate"))
        .toHaveText("Under estimateNone")
        // No difference to name between lines that run together.
        .expect(Locator.text("Estimated 1h 30m", { exact: true }))
        .toExist()
        .expect(Locator.inside(HtmlLocator.role("img"), Locator.text("estimate")))
        .toBeAbsent();
    }),
  ));

test("scene: an empty day says so, with no rows", () =>
  run(
    Effect.gen(function* () {
      const s = yield* open({ entries: [], running: null }, { stat: stat(0, 0), now: "17:00" });
      s.expect(Locator.text("No time data yet", { exact: true }))
        .toExist()
        .expect(HtmlLocator.role("list", { name: "Tasks" }))
        .toBeAbsent()
        .expect(Locator.text("No estimates to compare", { exact: true }))
        .toExist();
    }),
  ));

test("scene: past six tasks the rows closest to their estimates fold into one line that opens", () =>
  run(
    Effect.gen(function* () {
      // Seven half-hour tasks, each estimated at 30m less 0 to 6 minutes: the first is the closest.
      const entries = [0, 1, 2, 3, 4, 5, 6].map((i) =>
        entry(`t${i}`, `Task ${i}`, `0${i + 1}:00`, `0${i + 1}:30`, { estimate: 30 - i, done: true }),
      );
      const s = yield* open({ entries, running: null }, { stat: stat(210, 7), now: "17:00" });
      const rows = Locator.inside(HtmlLocator.role("list", { name: "Tasks" }), HtmlLocator.role("listitem"));
      // Bug caught: every row drawn, or the fold line missing so the rest cannot be reached.
      s.expect(rows)
        .toHaveCount(5)
        .expect(row("Task 0"))
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "2 more tasks" }))
        .toHaveAttribute("aria-expanded", "false");
      s.click(HtmlLocator.role("button", { name: "2 more tasks" }))
        .expect(rows)
        .toHaveCount(7)
        .expect(HtmlLocator.role("button", { name: "Show fewer tasks" }))
        .toHaveAttribute("aria-expanded", "true");
    }),
  ));
