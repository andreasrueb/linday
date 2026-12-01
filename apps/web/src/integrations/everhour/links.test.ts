import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  addInEverhour,
  at,
  bookings,
  connect,
  DAY,
  entriesOf,
  entry,
  everhour,
  exec,
  fakeFollower,
  keychain,
  linearTask,
  ms,
  run,
  TASKS,
  timesheet,
} from "./testing";

test("a task without an Everhour task waits until one is chosen; a skipped task is never sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      const sync = yield* connect;
      yield* entry("e1", "m", `${DAY}T10:00`, `${DAY}T10:45`);
      yield* entry("e2", "p", `${DAY}T11:00`, `${DAY}T11:30`);
      yield* sync.chooseTask("p", null);
      yield* sync.sync;
      const waiting = (yield* sync.attention).unmatched.map(({ taskId, days, localMs }) => ({ taskId, days, localMs }));
      const callsBefore = [...ev.calls];
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.sync;
      return { waiting, callsBefore, after: (yield* sync.attention).unmatched };
    }),
  );
  expect(result).toEqual({ waiting: [{ taskId: "m", days: 1, localMs: 2_700_000 }], callsBefore: [], after: [] });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:ops7", day: DAY, seconds: 2_700 }]);
});

test("a skipped task sends only what changes after it gets an Everhour task, also when matched by its key again", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* sync.chooseTask("p", null);
      yield* sync.chooseTask("a", null);
      yield* entry("e1", "p", "2026-11-11T10:00", "2026-11-11T10:30");
      yield* entry("e2", "p", `${DAY}T09:00`, `${DAY}T09:45`);
      yield* entry("e3", "a", `${DAY}T10:00`, `${DAY}T10:20`);
      yield* sync.sync;
      yield* sync.chooseTask("p", TASKS[2]!);
      yield* sync.clearTask("a");
      yield* sync.sync;
      const callsAfterChoice = [...ev.calls];
      yield* entry("e4", "p", `${DAY}T11:00`, `${DAY}T11:15`);
      yield* entry("e5", "a", `${DAY}T11:15`, `${DAY}T11:25`);
      yield* sync.sync;
      return { callsAfterChoice, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    callsAfterChoice: [],
    bookings: [
      { taskId: "a", day: DAY, bookedS: 1_800, state: "synced" },
      { taskId: "p", day: "2026-11-11", bookedS: 1_800, state: "synced" },
      { taskId: "p", day: DAY, bookedS: 3_600, state: "synced" },
    ],
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:ops7", day: DAY, seconds: 900 },
  ]);
});

test("a timer running on a skipped task when it gets an Everhour task starts Everhour's timer for the time after only", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      yield* sync.chooseTask("m", null);
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("m", TASKS[2]!);
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "m" });
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "start", task: "ev:ops7", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:ops7", day: DAY, seconds: 1_800 }]);
});

test("choosing another Everhour task while the timer runs stops Everhour's timer on the old one and starts it on the new one", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Layouts" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[0]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", TASKS[2]!);
      const statusAfterChoice = (yield* sync.status).timer;
      yield* sync.sync;
      const timerAfterSwitch = ev.timer;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      const callsAtPause = [...ev.calls];
      yield* at(`${DAY}T10:05`);
      yield* sync.sync;
      yield* sync.sync;
      return { statusAfterChoice, timerAfterSwitch, callsAtPause, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    statusAfterChoice: { _tag: "Starting", taskId: "a", title: "Layouts" },
    timerAfterSwitch: { taskId: "ev:ops7", day: DAY, startedMs: ms(`${DAY}T09:30`) },
    callsAtPause: [
      { call: "start", task: "ev:241", day: DAY },
      { call: "stop" },
      { call: "start", task: "ev:ops7", day: DAY },
      { call: "stop" },
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 3_600, state: "synced" }],
  });
  expect(ev.calls).toEqual(result.callsAtPause);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 1_800 },
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
  ]);
});

test("forgetting the choice while the timer runs moves Everhour's timer to the task the key finds", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.clearTask("a");
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "start", task: "ev:ops7", day: DAY },
    { call: "stop" },
    { call: "start", task: "ev:241", day: DAY },
    { call: "stop" },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
    { task: "ev:241", day: DAY, seconds: 1_800 },
  ]);
});

test("a running task set to not be booked stops Everhour's timer, and the rest of the run is never sent", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Layouts" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[0]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", null);
      yield* sync.sync;
      const timerAfterSkip = ev.timer;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      return { timerAfterSkip, status: (yield* sync.status).timer, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    timerAfterSkip: null,
    status: { _tag: "Idle" },
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "dirty" }],
  });
  expect(ev.calls).toEqual([{ call: "start", task: "ev:241", day: DAY }, { call: "stop" }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("a booked task gives way once Linear lists its issue: Everhour's recent time and new time go to the listed task", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      // WEB-2 is assigned to the user and comes in from Linear.
      yield* linearTask("t1", "WEB-2");
      addInEverhour(ev, "ev:web2", DAY, 1800, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        links: yield* sql`SELECT task_id, everhour_task_id, matched_by FROM everhour_task_links ORDER BY task_id`,
        listed: yield* entriesOf("t1"),
        booked: yield* entriesOf("everhour:ev:web2"),
      };
    }),
  );
  expect(result).toEqual({
    links: [{ taskId: "t1", everhourTaskId: "ev:web2", matchedBy: "key" }],
    listed: [{ id: `everhour:t1:${DAY}`, durationMs: 5_400_000, source: "integration" }],
    booked: [],
  });
  expect(ev.calls).toEqual([]);
});

test("time on an issue outside the list lands on the Linear issue, taken in by its key as a booked task", async () => {
  const ev = everhour();
  const asked: string[][] = [];
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3.5 * 3600, ms(`${DAY}T12:00`));
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      // An Everhour task without a key: nothing to ask Linear for.
      addInEverhour(ev, "ev:internal", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return {
        tasks: yield* sql`SELECT id, title, presence FROM tasks ORDER BY id`,
        links: yield* sql`SELECT task_id, everhour_task_id, matched_by FROM everhour_task_links ORDER BY task_id`,
        entries: yield* entriesOf("linear:web2"),
      };
    }),
    keychain,
    fakeFollower(asked),
  );
  expect(result).toEqual({
    tasks: [
      { id: "a", title: "Issue WEB-241", presence: "listed" },
      { id: "everhour:ev:internal", title: "ev:internal", presence: "booked" },
      { id: "linear:web2", title: "Planning", presence: "booked" },
    ],
    links: [
      { taskId: "a", everhourTaskId: "ev:241", matchedBy: "key" },
      { taskId: "everhour:ev:internal", everhourTaskId: "ev:internal", matchedBy: "picked" },
      { taskId: "linear:web2", everhourTaskId: "ev:web2", matchedBy: "key" },
    ],
    entries: [{ id: `everhour:linear:web2:${DAY}`, durationMs: 3.5 * 3_600_000, source: "integration" }],
  });
  // Asked once: after that WEB-2 has its task, and WEB-241 never needed asking.
  expect(asked).toEqual([["WEB-2"]]);
});
