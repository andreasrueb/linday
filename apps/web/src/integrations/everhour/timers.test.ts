import { expect, test } from "bun:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Reads } from "@/data/Reads";
import type { TestServices } from "@/data/testing";
import { workedTodayMinutes } from "@/lib/balance";
import {
  addInEverhour,
  at,
  bookings,
  connect,
  DAY,
  dayTotals,
  entriesOf,
  entry,
  everhour,
  exec,
  linearTask,
  ms,
  run,
  startInEverhour,
  stopTimer,
  TASKS,
  timesheet,
} from "./testing";

test("the Everhour timer follows linday's, also across a switch, and what it booked is not sent again", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "WEB-24");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      const running = ev.timer?.taskId;
      yield* at(`${DAY}T09:20:10`);
      yield* exec({ _tag: "Start", taskId: "b" });
      yield* sync.sync;
      yield* at(`${DAY}T09:45`);
      yield* exec({ _tag: "Pause", taskId: "b" });
      yield* sync.sync;
      yield* sync.sync;
      return { running, bookings: yield* bookings };
    }),
  );
  expect(result.running).toBe("ev:241");
  // The closed WEB-24 task is the only one with that key, so it is used (and its time may be locked).
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:24", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 1_260 },
    { task: "ev:24", day: DAY, seconds: 1_500 },
  ]);
  expect(result.bookings).toEqual([
    { taskId: "a", day: DAY, bookedS: 1_260, state: "synced" },
    { taskId: "b", day: DAY, bookedS: 1_500, state: "synced" },
  ]);
});

test("a run stopped within its first second is booked once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:00:00.400`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 60 }]);
});

test("a timer started in Everhour runs in linday from its start, and pausing in linday stops it", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      startInEverhour(ev, "ev:241", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const running = yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      return { running, entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries` };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: ms(`${DAY}T09:00`) }],
    entries: [{ startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:30`) }],
  });
  expect(ev.calls).toEqual([{ call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a timer started in Everhour on a task linday has none for runs on a booked task, also after it was finished", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      const sync = yield* connect;
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const tasks = sql`SELECT id, title, status, running_since_ms, presence FROM tasks`;
      const firstDay = yield* tasks;
      const onBoard = yield* sql`SELECT task_id, day FROM task_days`;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "everhour:ev:ops7" });
      yield* sync.sync;
      const entries = (yield* entriesOf("everhour:ev:ops7")).map(({ durationMs, source }) => ({ durationMs, source }));
      yield* exec({ _tag: "Finish", taskId: "everhour:ev:ops7" });
      yield* at(`${NEXT}T10:00`);
      yield* exec({ _tag: "DayChange" });
      startInEverhour(ev, "ev:ops7", NEXT, ms(`${NEXT}T10:00`));
      yield* at(`${NEXT}T10:05`);
      yield* sync.sync;
      return { firstDay, onBoard, entries, nextDay: yield* tasks, elsewhere: (yield* sync.attention).elsewhere };
    }),
  );
  expect(result).toEqual({
    firstDay: [
      {
        id: "everhour:ev:ops7",
        title: "Standup [OPS-7]",
        status: "started",
        runningSinceMs: ms(`${DAY}T09:00`),
        presence: "booked",
      },
    ],
    onBoard: [{ taskId: "everhour:ev:ops7", day: DAY }],
    // Everhour's booking of the run is linday's own entry, not pulled again.
    entries: [{ durationMs: 1_800_000, source: "timer" }],
    nextDay: [
      {
        id: "everhour:ev:ops7",
        title: "Standup [OPS-7]",
        status: "started",
        runningSinceMs: ms(`${NEXT}T10:00`),
        presence: "booked",
      },
    ],
    elsewhere: [],
  });
  expect(ev.calls).toEqual([{ call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("a timer started in Everhour on a task several linday tasks book to, or one the user unlinked, starts nothing", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "r", title: "Retro" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.chooseTask("r", TASKS[2]!);
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:00`));
      yield* at(`${DAY}T09:10`);
      yield* sync.sync;
      // The task made for an Everhour task once, then unlinked by the user.
      yield* exec({ _tag: "CreateTask", id: "everhour:ev:241", title: "Dark mode toggle [WEB-241]" });
      startInEverhour(ev, "ev:241", DAY, ms(`${DAY}T09:20`));
      yield* at(`${DAY}T09:30`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id, running_since_ms FROM tasks ORDER BY id`;
    }),
  );
  expect(result).toEqual([
    { id: "everhour:ev:241", runningSinceMs: null },
    { id: "m", runningSinceMs: null },
    { id: "r", runningSinceMs: null },
  ]);
});

test("switching tasks in Everhour switches linday's timer at the same time", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:20`));
      yield* at(`${DAY}T09:21`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`,
        entries: yield* sql`SELECT task_id, started_at_ms, ended_at_ms FROM time_entries`,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ id: "m", runningSinceMs: ms(`${DAY}T09:20`) }],
    entries: [{ taskId: "a", startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:20`) }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }]);
});

test("a timer stopped in Everhour stops linday's at the same time, and nothing more is sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      stopTimer(ev, ms(`${DAY}T09:25`));
      yield* at(`${DAY}T09:26`);
      yield* sync.sync;
      const notice = Option.map(yield* sync.connection, (c) => c.lastError);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`,
        entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries`,
        notice,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: null }],
    entries: [{ startedAtMs: ms(`${DAY}T09:00`), endedAtMs: ms(`${DAY}T09:25`) }],
    notice: Option.some("Your Everhour timer was stopped outside Linday, so Linday stopped its timer too."),
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("a timer past midnight: Everhour books it all to the start date, and linday takes the rest back", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T23:30`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at("2026-11-13T00:10");
      yield* exec({ _tag: "DayChange" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a timer past midnight stops at midnight also when a pull from Everhour notices the new day first", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T23:30`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "OPS-7");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      // The Mac slept through midnight; the first command after it is the pull of time added in Everhour.
      addInEverhour(ev, "ev:ops7", NEXT, 600, ms(`${NEXT}T07:55`));
      yield* at(`${NEXT}T08:00`);
      yield* sync.sync;
      yield* sync.sync;
      const a = (yield* entriesOf("a")).map(({ durationMs, source }) => ({ durationMs, source }));
      const b = (yield* entriesOf("b")).map(({ durationMs, source }) => ({ durationMs, source }));
      return { a, b };
    }),
  );
  expect(result).toEqual({
    a: [{ durationMs: 1_800_000, source: "timer" }],
    b: [{ durationMs: 600_000, source: "integration" }],
  });
  // Everhour's timer is stopped too, and what it booked over the night is taken back.
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:ops7", day: NEXT, seconds: 600 },
    { task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
});

test("pausing while Everhour's timer is being started stops it, and linday's timer stays paused", async () => {
  const ev = everhour();
  const running = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:05`);
        yield* exec({ _tag: "Pause", taskId: "a" });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id FROM tasks WHERE running_since_ms IS NOT NULL`;
    }),
  );
  expect(running).toEqual([]);
  expect(ev.timer).toBe(null);
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 60 }]);
});

test("moving a running timer's start goes to Everhour at once, and nothing more when it stops", async () => {
  const ev = everhour();
  const steps = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      // Everhour's timer starts 20 seconds later: the minute before it is
      // linday's to send, the 20 seconds are in the timer's rounded-up run.
      yield* at(`${DAY}T09:00:20`);
      yield* sync.sync;
      yield* at(`${DAY}T09:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      yield* sync.sync;
      const earlier = timesheet(ev);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:30`) });
      yield* sync.sync;
      const later = timesheet(ev);
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      return { earlier, later, bookings: yield* bookings };
    }),
  );
  expect(steps).toEqual({
    earlier: [{ task: "ev:241", day: DAY, seconds: 3_600 }],
    later: [{ task: "ev:241", day: DAY, seconds: 1_800 }],
    bookings: [{ taskId: "a", day: DAY, bookedS: 3_600, state: "synced" }],
  });
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 3_600 },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_600 }]);
});

/** Today's time as the balance counts it, with linday's timer running since `since` (local time). */
const todayMinutes = Effect.fnUntraced(function* (since: string) {
  const now = yield* Clock.currentTimeMillis;
  return workedTodayMinutes(yield* (yield* Reads).balance, DAY, now - ms(since));
});

test("today's time counts a running timer's start moved earlier once, before and after its early part reached Everhour", async () => {
  const ev = everhour();
  const steps = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T05:00`, `${DAY}T08:00`);
      addInEverhour(ev, "ev:241", DAY, 3 * 3600, ms(`${DAY}T08:00`));
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:00:05`);
      yield* sync.sync;
      // Moved 27 minutes before Everhour's timer: Everhour holds none of it yet.
      yield* at(`${DAY}T09:00:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:33`) });
      const moved = yield* todayMinutes(`${DAY}T08:33`);
      yield* at(`${DAY}T09:00:18`);
      yield* sync.sync;
      yield* at(`${DAY}T09:01:30`);
      const booked = yield* todayMinutes(`${DAY}T08:33`);
      // Moved after Everhour's start: the early part is taken back.
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T09:10`) });
      yield* sync.sync;
      const later = yield* todayMinutes(`${DAY}T09:10`);
      return { moved, booked, later, total: yield* dayTotals };
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_620 },
    { call: "set", task: "ev:241", day: DAY, seconds: 3 * 3600 },
  ]);
  // 3h closed, plus 27m of the run; then Everhour's 3h 27m plus the minute only its timer holds; then 3h plus 10m.
  expect({ ...steps, total: steps.total.find((row) => row.day === DAY) }).toEqual({
    moved: 180 + 27,
    booked: 207 + 1,
    later: 180 + 10,
    total: { day: DAY, seconds: 3 * 3600 },
  });
});

test("an early part sent while reading Everhour's totals fails still counts once: the day's total holds it at once", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T05:00`, `${DAY}T08:00`);
      addInEverhour(ev, "ev:241", DAY, 3 * 3600, ms(`${DAY}T08:00`));
      const sync = yield* connect;
      yield* sync.sync;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:00:05`);
      yield* sync.sync;
      yield* at(`${DAY}T09:00:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:33`) });
      // Everhour cannot be reached right after it took the early part.
      ev.duringAdd = Effect.sync(() => {
        ev.down = true;
      });
      yield* at(`${DAY}T09:00:18`);
      yield* sync.sync;
      yield* at(`${DAY}T09:01:30`);
      return yield* todayMinutes(`${DAY}T08:33`);
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_620 },
  ]);
  expect(result).toBe(207 + 1);
});

test("a timer stopped in Everhour after its start was moved stops linday's too", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:10`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      yield* sync.sync;
      stopTimer(ev, ms(`${DAY}T09:25`));
      yield* at(`${DAY}T09:26`);
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        running: yield* sql`SELECT running_since_ms FROM tasks WHERE id = 'a'`,
        entries: yield* sql`SELECT started_at_ms, ended_at_ms FROM time_entries`,
      };
    }),
  );
  expect(result).toEqual({
    running: [{ runningSinceMs: null }],
    entries: [{ startedAtMs: ms(`${DAY}T08:00`), endedAtMs: ms(`${DAY}T09:25`) }],
  });
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 5_100 }]);
});

test("a start moved before Everhour's timer started still starts it, and the time before goes at once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* at(`${DAY}T09:05`);
      yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:30`) });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 2_100 },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_600 }]);
});

test("moving the start while Everhour's timer is being started keeps it running", async () => {
  const ev = everhour();
  const running = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:05`);
        yield* exec({ _tag: "CorrectRunningStart", taskId: "a", atMs: ms(`${DAY}T08:00`) });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      return ev.timer?.taskId;
    }),
  );
  expect(running).toBe("ev:241");
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "add", task: "ev:241", day: DAY, seconds: 3_600 },
  ]);
});

test("a timer started in Everhour while linday's already runs on the task: the time before goes at once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      // No Everhour task yet: linday's timer runs alone.
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      yield* sync.chooseTask("m", TASKS[2]!);
      startInEverhour(ev, "ev:ops7", DAY, ms(`${DAY}T09:15`));
      yield* at(`${DAY}T09:16`);
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "m" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:ops7", day: DAY, seconds: 900 }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("switching tasks while Everhour's timer is being started books the first run once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* linearTask("b", "WEB-24");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      ev.duringStart = Effect.gen(function* () {
        yield* at(`${DAY}T09:00:20`);
        yield* exec({ _tag: "Start", taskId: "b" });
      }).pipe(Effect.orDie, Effect.provideContext(yield* Effect.context<TestServices>()));
      yield* sync.sync;
      yield* sync.sync;
      yield* at(`${DAY}T09:30:20`);
      yield* exec({ _tag: "Pause", taskId: "b" });
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:24", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 60 },
    { task: "ev:24", day: DAY, seconds: 1_800 },
  ]);
});

test("a timer run whose record comes back without history is not sent again: the user checks the day", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      ev.dropHistory = true;
      yield* at(`${DAY}T09:30`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      const asked = (yield* sync.attention).refused.map((day) => day.note);
      yield* sync.resolve("a", DAY, "accept");
      // The run shown meanwhile as Everhour's own time goes, which the next sync compares.
      yield* sync.sync;
      yield* sync.sync;
      return { asked, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    asked: [
      "Linday could not read what Everhour's timer booked on this day. Check the day in Everhour: if the run is there, choose Leave it; if not, Try again.",
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "synced" }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});
