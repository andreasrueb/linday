import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import type { ChartEntry, ChartRunning } from "@/data/Reads";
import { daySummary, foldRows, rowScaleMs, type TaskResult, taskResults } from "./dayEstimates";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");
const DAY = "2026-01-05";
const ms = (hhmm: string, day = DAY) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(`${day}T${hhmm}`, { timeZone: zone, adjustForTimeZone: true }));
const minutes = (n: number) => n * 60_000;

const entry = (
  taskId: string,
  from: string | null,
  durationMinutes: number,
  task: { readonly estimate?: number | null; readonly doneDay?: string | null; readonly before?: number } = {},
): ChartEntry => ({
  id: `${taskId}-${from}`,
  taskId,
  day: DAY,
  startedAtMs: from === null ? null : ms(from),
  endedAtMs: from === null ? null : ms(from) + minutes(durationMinutes),
  durationMs: minutes(durationMinutes),
  source: "timer",
  title: `Task ${taskId}`,
  estimateMinutes: task.estimate ?? null,
  doneDay: task.doneDay ?? null,
  trackedBeforeMs: minutes(task.before ?? 0),
});

const results = (entries: ReadonlyArray<ChartEntry>, running: ChartRunning | null = null, now = "17:00", isToday = true) =>
  taskResults({ entries, running, day: DAY, isToday, nowMs: ms(now), zone });

test("each task's day against what was left of its estimate, in the order first started", () => {
  const rows = results(
    [
      // Started second, finished under: 2h 30m of 4h.
      entry("under", "09:00", 150, { estimate: 240, doneDay: DAY }),
      // Started first: 1h of 2h, 1h 30m of it used on earlier days, finished.
      entry("before", "08:00", 60, { estimate: 120, doneDay: DAY, before: 90 }),
      // Two pieces around lunch adding up to 4h 15m of 1h, finished.
      entry("over", "11:45", 45, { estimate: 60, doneDay: DAY }),
      entry("over", "13:15", 210, { estimate: 60, doneDay: DAY }),
      // Not finished, within its estimate.
      entry("open", "16:30", 10, { estimate: 60 }),
      // No estimate, and time without a time of day.
      entry("none", null, 30),
    ],
    { taskId: "run", title: "Task run", runningSinceMs: ms("16:40"), estimateMinutes: 60, trackedBeforeMs: 0 },
  );
  const row = (r: TaskResult) => [
    r.taskId,
    r.trackedMs / 60_000,
    r.leftMs === null ? null : r.leftMs / 60_000,
    r.outcome,
    r.differenceMs / 60_000,
  ];
  // Bugs caught: earlier days ignored ("before" would be under by 1h), pieces not added up,
  // the running timer's time left out, an unfinished task called under, time without a clock sorted first.
  expect(rows.map(row)).toEqual([
    ["before", 60, 30, "over", 30],
    ["under", 150, 240, "under", -90],
    ["over", 255, 60, "over", 195],
    ["open", 10, 60, "open", -50],
    ["run", 20, 60, "running", -40],
    ["none", 30, null, "none", 0],
  ]);
});

test("the running timer counts only today, and a task worked on further today is one row", () => {
  const running: ChartRunning = {
    taskId: "a",
    title: "Task a",
    runningSinceMs: ms("10:00"),
    estimateMinutes: 30,
    trackedBeforeMs: 0,
  };
  const entries = [entry("a", "09:00", 20, { estimate: 30 })];
  // 20m and 30m running cross the 30m estimate. Bug caught: a second row for the running timer.
  expect(results(entries, running, "10:30").map((r) => [r.taskId, r.trackedMs / 60_000, r.outcome])).toEqual([["a", 50, "over"]]);
  // A past day shows only its entries. Bug caught: the timer counted on every day.
  expect(results(entries, running, "10:30", false).map((r) => [r.taskId, r.trackedMs / 60_000, r.outcome])).toEqual([
    ["a", 20, "open"],
  ]);
});

test("the day's figures count finished tasks and those over, not the ones still within their estimate", () => {
  const summary = daySummary(
    results([
      entry("under", "09:00", 150, { estimate: 240, doneDay: DAY }),
      entry("over", "12:00", 255, { estimate: 60, doneDay: DAY }),
      entry("openOver", "16:30", 40, { estimate: 30 }),
      entry("open", "17:10", 10, { estimate: 60 }),
      entry("none", "17:20", 30, { doneDay: DAY }),
    ]),
  );
  // Bugs caught: an unfinished task within its estimate counted as under, or a task without an estimate compared.
  expect(summary).toEqual({
    under: { count: 1, ms: minutes(90) },
    over: { count: 2, ms: minutes(195 + 10) },
    comparedTrackedMs: minutes(150 + 255 + 40),
    comparedEstimateMs: minutes(240 + 60 + 30),
    comparedCount: 3,
  });
});

test("past the limit the rows furthest from their estimates stay, in their order, and the rest fold into the last place", () => {
  const rows = results(
    [10, 50, 5, 40, 30, 20, 0].map((over, i) => entry(`t${i}`, `0${i + 1}:00`, 30 + over, { estimate: 30, doneDay: DAY })),
  );
  const ids = (rs: ReadonlyArray<TaskResult>) => rs.map((r) => r.taskId);
  // Bug caught: the first rows kept instead of the furthest, or the order of the day lost.
  expect([ids(foldRows(rows).shown), ids(foldRows(rows).folded)]).toEqual([
    ["t0", "t1", "t3", "t4", "t5"],
    ["t2", "t6"],
  ]);
  expect(foldRows(rows.slice(0, 6)).folded).toEqual([]);
});

test("a task's time counts to the nearest minute, so its difference adds up with the time shown", () => {
  // 2h 29m 50s of 4h, finished. Bug caught: "2h 30m / 4h" beside a difference of 1h 29m.
  const [row] = results([{ ...entry("a", "09:00", 150, { estimate: 240, doneDay: DAY }), durationMs: minutes(150) - 10_000 }]);
  expect([row!.trackedMs, row!.differenceMs]).toEqual([minutes(150), -minutes(90)]);
});

test("the rows' scale ends on the whole hour above the longest time or estimate", () => {
  const rows = results([entry("a", "09:00", 150, { estimate: 240 }), entry("b", "13:00", 255, { estimate: 60 })]);
  expect([rowScaleMs(rows), rowScaleMs([])]).toEqual([minutes(300), minutes(60)]);
});
