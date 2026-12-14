import { expect, test } from "bun:test";
import type { Command, Origin } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Commands } from "./Commands";
import { Reads } from "./Reads";
import { countStatements, runTest, setLocalTime } from "./testing";

const everhour: Origin = { _tag: "Integration", integrationId: "everhour" };
const ms = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: "Europe/Zurich", adjustForTimeZone: true }));
const minutes = (n: number) => n * 60_000;

const run = Effect.fn("run")(function* (commands: ReadonlyArray<Command>, origin?: Origin) {
  for (const command of commands) yield* (yield* Commands).execute(command, origin);
});

/**
 * Two days of use: a task worked on, carried over, finished, reopened and
 * finished again; one only planned; one removed from a day; one planned for
 * later; one carried from an earlier day; one never planned; one removed from
 * today; one finished on the first day; and time pulled
 * from an integration for a task that is running now (3 November, 11:20).
 */
const seed = Effect.gen(function* () {
  yield* setLocalTime("2026-11-02T08:00");
  yield* run([
    { _tag: "CreateTask", id: "a", title: "Write", estimateMinutes: 120 },
    { _tag: "CreateTask", id: "b", title: "Review" },
    { _tag: "CreateTask", id: "c", title: "Hidden" },
    { _tag: "CreateTask", id: "d", title: "Later" },
    { _tag: "CreateTask", id: "e", title: "Old" },
    { _tag: "CreateTask", id: "f", title: "Never planned" },
    { _tag: "CreateTask", id: "g", title: "Dropped today" },
    { _tag: "CreateTask", id: "h", title: "Done yesterday" },
    { _tag: "CreateLabel", id: "l1", name: "work", color: "blue" },
    { _tag: "CreateLabel", id: "l2", name: "Ärger", color: "red" },
    { _tag: "SetLabels", taskId: "a", labelIds: ["l1", "l2"] },
    { _tag: "Plan", taskId: "a", day: "2026-11-02", plannedMinutes: 60 },
    { _tag: "Plan", taskId: "b", day: "2026-11-02" },
    { _tag: "Plan", taskId: "c", day: "2026-11-02" },
    { _tag: "Plan", taskId: "d", day: "2026-11-04" },
    { _tag: "Plan", taskId: "e", day: "2026-11-01" },
  ]);
  yield* setLocalTime("2026-11-02T09:00");
  yield* run([{ _tag: "Start", taskId: "a" }]);
  yield* setLocalTime("2026-11-02T10:00");
  yield* run([
    { _tag: "Pause", taskId: "a" },
    { _tag: "Unplan", taskId: "c", day: "2026-11-02" },
    { _tag: "Finish", taskId: "h" },
  ]);
  yield* setLocalTime("2026-11-03T08:00");
  yield* run([
    { _tag: "DayChange" },
    { _tag: "Plan", taskId: "g", day: "2026-11-03" },
    { _tag: "Unplan", taskId: "g", day: "2026-11-03" },
  ]);
  yield* setLocalTime("2026-11-03T09:00");
  yield* run([{ _tag: "Start", taskId: "a" }]);
  yield* setLocalTime("2026-11-03T09:30");
  yield* run([{ _tag: "Finish", taskId: "a" }]);
  yield* setLocalTime("2026-11-03T10:00");
  yield* run([{ _tag: "Reopen", taskId: "a" }]);
  yield* setLocalTime("2026-11-03T10:05");
  yield* run([{ _tag: "Finish", taskId: "a" }]);
  yield* run(
    [
      {
        _tag: "AddTimeEntry",
        id: "everhour:1",
        taskId: "b",
        time: { _tag: "Duration", day: "2026-11-03", durationMs: minutes(30) },
      },
    ],
    everhour,
  );
  yield* setLocalTime("2026-11-03T11:00");
  yield* run([{ _tag: "Start", taskId: "b" }]);
  yield* setLocalTime("2026-11-03T11:20");
});

const labelsOfA = [
  { id: "l2", name: "Ärger", nameKey: "ärger", color: "red" },
  { id: "l1", name: "work", nameKey: "work", color: "blue" },
];

const summary = (id: string, title: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title,
  description: null,
  estimateMinutes: null,
  position: 1000 * " abcdefgh".indexOf(id),
  status: "ready",
  runningSinceMs: null,
  doneDay: null,
  createdAtMs: ms("2026-11-02T08:00"),
  trackedTotalMs: 0,
  labels: [],
  presence: "listed",
  ...overrides,
});

const taskA = summary("a", "Write", {
  estimateMinutes: 120,
  status: "done",
  doneDay: "2026-11-03",
  trackedTotalMs: minutes(90),
  labels: labelsOfA,
});
const taskB = summary("b", "Review", {
  status: "started",
  runningSinceMs: ms("2026-11-03T11:00"),
  trackedTotalMs: minutes(30),
});
const taskE = summary("e", "Old");

const timerEntry = (taskId: string, from: string, to: string) => ({
  taskId,
  day: from.slice(0, 10),
  startedAtMs: ms(from),
  endedAtMs: ms(to),
  durationMs: ms(to) - ms(from),
  source: "timer",
});
const pulledEntry = {
  id: "everhour:1",
  taskId: "b",
  day: "2026-11-03",
  startedAtMs: null,
  endedAtMs: null,
  durationMs: minutes(30),
  source: "integration",
};

/** Entry ids made by the timer are random; compare everything else. */
const withoutTimerIds = <E extends { id: string; source: string }>(entries: ReadonlyArray<E>) =>
  entries.map((entry) => (entry.source === "timer" ? { ...entry, id: "timer" } : entry));

test("a past board shows its visible rows in order, with that day's time and the status at its end", async () => {
  const { result, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      return yield* countStatements((yield* Reads).board("2026-11-02"));
    }),
  );
  expect(result.map((item) => ({ ...item, entries: withoutTimerIds(item.entries) }))).toEqual([
    {
      task: taskA,
      day: "2026-11-02",
      kind: "planned",
      position: 1000,
      plannedMinutes: 60,
      trackedOnDayMs: minutes(60),
      statusAsOfDay: "started",
      entries: [{ id: "timer", ...timerEntry("a", "2026-11-02T09:00", "2026-11-02T10:00") }],
    },
    {
      task: taskB,
      day: "2026-11-02",
      kind: "planned",
      position: 2000,
      plannedMinutes: null,
      trackedOnDayMs: 0,
      statusAsOfDay: "ready",
      entries: [],
    },
    {
      task: summary("h", "Done yesterday", { status: "done", doneDay: "2026-11-02" }),
      day: "2026-11-02",
      kind: "worked",
      position: 3000,
      plannedMinutes: null,
      trackedOnDayMs: 0,
      statusAsOfDay: "done",
      entries: [],
    },
  ]);
  expect(statements).toHaveLength(1);
});

test("today's board lists carried tasks after each other, with pulled duration-only time", async () => {
  const { result, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      return yield* countStatements((yield* Reads).board("2026-11-03"));
    }),
  );
  expect(
    result.map((item) => [item.task.id, item.kind, item.position, item.trackedOnDayMs, withoutTimerIds(item.entries)]),
  ).toEqual([
    ["a", "carried", 1000, minutes(30), [{ id: "timer", ...timerEntry("a", "2026-11-03T09:00", "2026-11-03T09:30") }]],
    ["e", "carried", 2000, 0, []],
    ["b", "carried", 3000, minutes(30), [pulledEntry]],
  ]);
  expect(statements).toHaveLength(1);
});

test("the planning range reads every day in one statement", async () => {
  const { result, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      return yield* countStatements((yield* Reads).planning("2026-11-03", "2026-11-05"));
    }),
  );
  expect(result.map((item) => [item.day, item.task.id, item.kind])).toEqual([
    ["2026-11-03", "a", "carried"],
    ["2026-11-03", "e", "carried"],
    ["2026-11-03", "b", "carried"],
    ["2026-11-04", "d", "planned"],
  ]);
  expect(result[1]?.task).toEqual(taskE);
  expect(statements).toHaveLength(1);
});

test("the backlog holds unfinished tasks with nothing visible today or later, also ones removed from a day, and counts them", async () => {
  const { backlog, count } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      const reads = yield* Reads;
      return { backlog: yield* countStatements(reads.backlog("2026-11-03")), count: yield* reads.backlogCount("2026-11-03") };
    }),
  );
  expect(backlog.result).toEqual([summary("c", "Hidden"), summary("f", "Never planned"), summary("g", "Dropped today")]);
  expect(backlog.statements).toHaveLength(1);
  expect(count).toBe(3);
});

test("the planned days from a day on count planned and carried tasks, as the statistics do", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* seed;
      return yield* (yield* Reads).plannedDays("2026-11-02");
    }),
  );
  // Not the 1st, before; c removed from the 2nd, g from the 3rd, and h only worked on, do not count.
  expect(result).toEqual([
    { day: "2026-11-02", plannedTasks: 2 },
    { day: "2026-11-03", plannedTasks: 3 },
    { day: "2026-11-04", plannedTasks: 1 },
  ]);
});

test("a task's detail has its days and entries from one snapshot", async () => {
  const { result, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      const reads = yield* Reads;
      return yield* countStatements(Effect.all({ found: reads.task("a"), missing: reads.task("nope") }));
    }),
  );
  const found = Option.getOrThrow(result.found);
  expect({
    task: found.task,
    days: found.days.map((d) => [d.day, d.kind, d.plannedMinutes]),
    entries: found.entries.map((e) => [e.day, e.durationMs]),
    missing: result.missing,
  }).toEqual({
    task: taskA,
    days: [
      ["2026-11-02", "planned", 60],
      ["2026-11-03", "carried", null],
    ],
    entries: [
      ["2026-11-02", minutes(60)],
      ["2026-11-03", minutes(30)],
    ],
    missing: Option.none(),
  });
  // Three statements for the found task, one for the missing one.
  expect(statements).toHaveLength(4);
});

test("statistics count plans, worked time and completions per day, with the running timer", async () => {
  const { result, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      return yield* countStatements((yield* Reads).stats());
    }),
  );
  const day = (
    d: string,
    plannedTasks: number,
    plannedMinutes: number,
    workedTasks: number,
    tracked: number,
    completed: number,
  ) => ({
    day: d,
    plannedTasks,
    plannedMinutes,
    workedTasks,
    trackedMs: minutes(tracked),
    completedTasks: completed,
  });
  expect(result).toEqual({
    days: [
      day("2026-11-01", 1, 0, 0, 0, 0),
      // c was removed from the 2nd and h only worked on, so neither counts as planned.
      day("2026-11-02", 2, 60, 1, 60, 1),
      // a was finished twice on the 3rd: one completion.
      day("2026-11-03", 3, 0, 2, 60, 1),
      day("2026-11-04", 1, 0, 0, 0, 0),
    ],
    running: { taskId: "b", title: "Review", runningSinceMs: ms("2026-11-03T11:00") },
  });
  expect(statements).toHaveLength(2);
});

test("a day's chart has its entries with task titles and the time before the day, and the running timer with its estimate", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* seed;
      // The running task gets an estimate and 45 minutes on the day before.
      yield* run([{ _tag: "UpdateTask", taskId: "b", estimateMinutes: 90 }]);
      yield* run(
        [
          {
            _tag: "AddTimeEntry",
            id: "everhour:2",
            taskId: "b",
            time: { _tag: "Duration", day: "2026-11-02", durationMs: minutes(45) },
          },
        ],
        everhour,
      );
      const reads = yield* Reads;
      const { result: chart, statements } = yield* countStatements(reads.dayChart("2026-11-03"));
      return {
        chart,
        statements,
        earlier: yield* reads.dayChart("2026-11-02"),
        recent: yield* reads.recentEntries("2026-11-03"),
      };
    }),
  );
  expect({
    entries: result.chart.entries.map((e) => [e.title, e.startedAtMs, e.durationMs, e.trackedBeforeMs]),
    running: result.chart.running,
    // Seen from the day before, nothing came earlier. Bug caught: the task's whole time counted as before.
    earlier: [result.earlier.entries.map((e) => [e.title, e.trackedBeforeMs]), result.earlier.running?.trackedBeforeMs],
    recent: result.recent.map((e) => [e.title, e.day, e.durationMs, e.trackedBeforeMs]),
  }).toEqual({
    entries: [
      // Bug caught: the time before the day missing, or the day's own time counted in it.
      ["Review", null, minutes(30), minutes(45)],
      ["Write", ms("2026-11-03T09:00"), minutes(30), minutes(60)],
    ],
    running: {
      taskId: "b",
      title: "Review",
      runningSinceMs: ms("2026-11-03T11:00"),
      estimateMinutes: 90,
      trackedBeforeMs: minutes(45),
    },
    earlier: [
      [
        ["Review", 0],
        ["Write", 0],
      ],
      0,
    ],
    recent: [
      ["Review", "2026-11-02", minutes(45), 0],
      ["Write", "2026-11-02", minutes(60), 0],
    ],
  });
  // Still one statement for the entries and one for the timer.
  expect(result.statements).toHaveLength(2);
});

test("the palette lists every task with the first day from today on that shows it", async () => {
  const { today, tomorrow, statements } = await runTest(
    Effect.gen(function* () {
      yield* seed;
      // Planned twice: the earlier day counts.
      yield* run([{ _tag: "Plan", taskId: "d", day: "2026-11-06" }]);
      const reads = yield* Reads;
      const { result, statements } = yield* countStatements(reads.palette("2026-11-03"));
      return { today: result, tomorrow: yield* reads.palette("2026-11-04"), statements };
    }),
  );
  const days = (tasks: typeof today) => tasks.map((task) => [task.id, task.plannedDay]);
  // Done tasks too; a day the task was removed from ("c", "g") is not a plan.
  expect(days(today)).toEqual([
    ["a", "2026-11-03"],
    ["b", "2026-11-03"],
    ["c", null],
    ["d", "2026-11-04"],
    ["e", "2026-11-03"],
    ["f", null],
    ["g", null],
    ["h", null],
  ]);
  expect(today[0]).toEqual({ ...taskA, plannedDay: "2026-11-03" });
  // Seen from the next day, earlier boards no longer count.
  expect(days(tomorrow).filter(([, day]) => day !== null)).toEqual([["d", "2026-11-04"]]);
  expect(statements).toHaveLength(1);
});

test("the task worked on last is the one whose work ended latest, and none once it is finished", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const reads = yield* Reads;
      yield* setLocalTime("2026-11-03T09:00");
      yield* run([
        { _tag: "CreateTask", id: "a", title: "Write" },
        { _tag: "CreateTask", id: "b", title: "Review" },
      ]);
      const nothingYet = yield* reads.lastWorked;
      // b first, then a: a is the last one worked on, though b comes later by id.
      yield* run([{ _tag: "Start", taskId: "b" }]);
      yield* setLocalTime("2026-11-03T09:30");
      yield* run([{ _tag: "Start", taskId: "a" }]);
      yield* setLocalTime("2026-11-03T10:00");
      yield* run([{ _tag: "Pause", taskId: "a" }]);
      const paused = yield* reads.lastWorked;
      yield* run([{ _tag: "Finish", taskId: "a" }]);
      // b was worked on before a, but it is not what was paused.
      const finished = yield* reads.lastWorked;
      return { nothingYet, paused, finished };
    }),
  );
  expect(result).toEqual({
    nothingYet: null,
    paused: { taskId: "a", title: "Write", endedAtMs: ms("2026-11-03T10:00") },
    finished: null,
  });
});

test("the schedule versions read back as saved", async () => {
  const version = (effectiveFrom: string, dayMinutes: number) => ({
    effectiveFrom,
    monMinutes: dayMinutes,
    tueMinutes: dayMinutes,
    wedMinutes: dayMinutes,
    thuMinutes: dayMinutes,
    friMinutes: dayMinutes,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes: 45,
    startMinutes: 480,
    breakStartMinutes: null,
    fullTimeMinutes: 2520,
  });
  const schedules = await runTest(
    Effect.gen(function* () {
      yield* setLocalTime("2026-11-03T12:00");
      yield* run([
        { _tag: "SetWorkSchedule", schedule: version("2027-01-04", 432) },
        { _tag: "SetWorkSchedule", schedule: version("1970-01-01", 504) },
      ]);
      return yield* (yield* Reads).workSchedules;
    }),
  );
  expect(schedules).toEqual([version("1970-01-01", 504), version("2027-01-04", 432)]);
});

test("the balance reads its start, corrections and checked days, each day's time from linday and Everhour, and whether Everhour supplies time off", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* setLocalTime("2026-11-03T12:00");
      yield* run([
        { _tag: "CreateTask", id: "a", title: "Write" },
        {
          _tag: "AddTimeEntry",
          id: "e1",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms("2026-11-02T09:00"), endedAtMs: ms("2026-11-02T10:00") },
        },
        {
          _tag: "AddTimeEntry",
          id: "e2",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms("2026-11-02T11:00"), endedAtMs: ms("2026-11-02T11:30") },
        },
        { _tag: "SetBalanceStart", start: { firstDay: "2026-11-01", openingMinutes: 90, note: null } },
        { _tag: "SaveBalanceCorrection", correction: { id: "c1", day: "2026-11-02", minutes: -60, note: "Paid out" } },
        { _tag: "SetDayChecked", day: "2026-11-01", checked: true },
      ]);
      // Everhour has the 2nd with more time (booked elsewhere too) and the 1st with none.
      yield* sql`INSERT INTO everhour_days ${sql.insert([
        { day: "2026-11-01", seconds: 0 },
        { day: "2026-11-02", seconds: 7200 },
      ])}`;
      const unconnected = yield* (yield* Reads).balance;
      const sources = Effect.map((yield* Reads).balance, ({ everhour, everhourTimeOff }) => ({ everhour, everhourTimeOff }));
      // Connected: its totals count; its time off only while the account may read it.
      yield* sql`INSERT INTO integration_connections (integration_id, settings)
                 VALUES ('everhour', '{"timeOffUnavailable":true}')`;
      const unreadable = yield* sources;
      yield* sql`UPDATE integration_connections SET settings = '{}' WHERE integration_id = 'everhour'`;
      return { unconnected, connected: [unreadable, yield* sources] };
    }),
  );
  expect(result).toEqual({
    unconnected: {
      start: { firstDay: "2026-11-01", openingMinutes: 90, note: null },
      corrections: [{ id: "c1", day: "2026-11-02", minutes: -60, note: "Paid out" }],
      checkedDays: ["2026-11-01"],
      worked: [
        { day: "2026-11-01", trackedMs: 0, everhourSeconds: 0 },
        { day: "2026-11-02", trackedMs: minutes(90), everhourSeconds: 7200 },
      ],
      everhour: false,
      everhourTimeOff: false,
      everhourRuns: [],
    },
    connected: [
      { everhour: true, everhourTimeOff: false },
      { everhour: true, everhourTimeOff: true },
    ],
  });
});

test("the balance reads the timer run Everhour's timer mirrors, with its day's booking and linday's own closed time there", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* setLocalTime("2026-11-03T09:00");
      yield* run([
        { _tag: "CreateTask", id: "a", title: "Write" },
        { _tag: "CreateTask", id: "b", title: "Review" },
        // 1h 0m 30s counts as 61 minutes, as the sync books it.
        {
          _tag: "AddTimeEntry",
          id: "e1",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms("2026-11-03T06:00"), endedAtMs: ms("2026-11-03T07:00:30") },
        },
        // Another day's time is not the run day's.
        {
          _tag: "AddTimeEntry",
          id: "e2",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms("2026-11-02T06:00"), endedAtMs: ms("2026-11-02T08:00") },
        },
        { _tag: "Start", taskId: "a" },
      ]);
      // Time pulled from Everhour is Everhour's, not linday's share.
      yield* sql`INSERT INTO time_entries (id, task_id, day, started_at_ms, ended_at_ms, duration_ms, source)
                 VALUES ('everhour:a:2026-11-03', 'a', '2026-11-03', NULL, NULL, 1800000, 'integration')`;
      yield* sql`INSERT INTO everhour_bookings (task_id, day, booked_s, state, version) VALUES ('a', '2026-11-03', 5280, 'synced', 1)`;
      yield* sql`INSERT INTO everhour_timer_runs ${sql.insert([
        {
          task_id: "a",
          started_at_ms: ms("2026-11-03T08:33"),
          phase: "running",
          day: "2026-11-03",
          everhour_task_id: "ev:1",
          started_at: "2026-11-03 08:00:05",
        },
        // A start on its way, and a run being stopped: neither runs in Everhour now.
        {
          task_id: "b",
          started_at_ms: ms("2026-11-03T08:00"),
          phase: "wanted",
          day: null,
          everhour_task_id: null,
          started_at: null,
        },
        {
          task_id: "b",
          started_at_ms: ms("2026-11-03T07:00"),
          phase: "stopping",
          day: "2026-11-03",
          everhour_task_id: "ev:2",
          started_at: "2026-11-03 06:00:00",
        },
      ])}`;
      return (yield* (yield* Reads).balance).everhourRuns;
    }),
  );
  expect(result).toEqual([
    {
      day: "2026-11-03",
      startedAtMs: ms("2026-11-03T08:33"),
      everhourStartedAt: "2026-11-03 08:00:05",
      bookedS: 5280,
      closedS: 61 * 60,
    },
  ]);
});

test("the user's time off reads latest first, without an integration's on the same days, and says whether Everhour supplies time off", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* setLocalTime("2026-11-03T12:00");
      const own = (id: string, startDay: string, endDay = startDay): Command => ({
        _tag: "SaveTimeOff",
        id,
        startDay,
        endDay,
        portion: "full",
        minutes: null,
        kind: "Vacation",
      });
      yield* run([own("past", "2026-10-30"), own("week", "2026-12-21", "2026-12-24"), own("holiday", "2026-11-02")]);
      // Everhour has the same Monday, as an Everhour sync after the user's entry would write it.
      yield* run(
        [
          {
            _tag: "ReplaceTimeOff",
            source: "everhour",
            from: "2026-11-01",
            to: "2026-11-30",
            entries: [
              {
                sourceId: "9",
                startDay: "2026-11-02",
                endDay: "2026-11-02",
                portion: "full",
                minutes: null,
                weekends: "skip",
                kind: "Holiday",
                note: null,
              },
            ],
          },
        ],
        everhour,
      );
      const unconnected = yield* (yield* Reads).ownTimeOff;
      // Connected, but Everhour does not let the account read time off: it is entered here.
      yield* sql`INSERT INTO integration_connections (integration_id, settings)
                 VALUES ('everhour', '{"timeOffUnavailable":true}')`;
      const unreadable = yield* (yield* Reads).ownTimeOff;
      yield* sql`UPDATE integration_connections SET settings = '{}' WHERE integration_id = 'everhour'`;
      const connected = yield* (yield* Reads).ownTimeOff;
      return {
        ids: unconnected.entries.map((entry) => entry.sourceId),
        everhourTimeOff: [unconnected.everhourTimeOff, unreadable.everhourTimeOff, connected.everhourTimeOff],
        all: (yield* (yield* Reads).timeOff).length,
      };
    }),
  );
  expect(result).toEqual({ ids: ["week", "holiday", "past"], everhourTimeOff: [false, false, true], all: 4 });
});

test("whether any task exists: none in an empty database, and a booked task counts as one", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      const reads = yield* Reads;
      const empty = yield* reads.hasTasks;
      // A booked task shows in no backlog and on no board without time, yet it is a task.
      yield* run([{ _tag: "CreateTask", id: "b", title: "Write report", presence: "booked" }], everhour);
      return { empty, booked: yield* reads.hasTasks, backlog: yield* reads.backlogCount("2026-11-02") };
    }),
  );
  expect(result).toEqual({ empty: false, booked: true, backlog: 0 });
});
