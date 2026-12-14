import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { addInEverhour, at, connect, DAY, entry, everhour, exec, linearTask, ms, run } from "./testing";

test("the status tells what Everhour's timer does for linday's: starting, running since Everhour's start, stopping, linday only", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      const timer = Effect.map(sync.status, (status) => status.timer);
      const idle = yield* timer;
      yield* exec({ _tag: "Start", taskId: "a" });
      const starting = yield* timer;
      // Everhour's timer starts three minutes after linday's.
      yield* at(`${DAY}T09:03`);
      yield* sync.sync;
      const running = yield* timer;
      ev.down = true;
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      const stopping = yield* timer;
      ev.down = false;
      yield* sync.sync;
      const stopped = yield* timer;
      yield* exec({ _tag: "Start", taskId: "m" });
      yield* sync.sync;
      const unmatched = yield* timer;
      yield* sync.chooseTask("m", null);
      const skipped = yield* timer;
      return { idle, starting, running, stopping, stopped, unmatched, skipped };
    }),
  );
  expect(result).toEqual({
    idle: { _tag: "Idle" },
    starting: { _tag: "Starting", taskId: "a", title: "Issue WEB-241" },
    running: {
      _tag: "Running",
      taskId: "a",
      title: "Issue WEB-241",
      everhourTaskName: "Dark mode toggle [WEB-241]",
      sinceMs: ms(`${DAY}T09:03`),
      day: DAY,
    },
    stopping: { _tag: "Stopping" },
    stopped: { _tag: "Idle" },
    unmatched: { _tag: "LindayOnly", taskId: "m", title: "Team meeting", why: "unmatched" },
    skipped: { _tag: "LindayOnly", taskId: "m", title: "Team meeting", why: "skipped" },
  });
});

test("the status counts what waits while Everhour is down: time to add and to take back, on tasks with an Everhour task only", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      yield* exec({ _tag: "CreateTask", id: "p", title: "Private errand" });
      const sync = yield* connect;
      yield* sync.chooseTask("p", null);
      yield* entry("e0", "a", "2026-11-11T10:00", "2026-11-11T10:10");
      yield* sync.sync;
      const waiting = Effect.map(sync.status, ({ reachable, toSendS }) => ({ reachable, toSendS }));
      const sent = yield* waiting;

      ev.down = true;
      yield* exec({ _tag: "DeleteTimeEntry", entryId: "e0" });
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* entry("e2", "m", `${DAY}T11:00`, `${DAY}T11:45`);
      yield* entry("e3", "p", `${DAY}T11:45`, `${DAY}T12:00`);
      yield* sync.sync;
      const whileDown = yield* waiting;

      ev.down = false;
      yield* sync.sync;
      return { sent, whileDown, back: yield* waiting };
    }),
  );
  expect(result).toEqual({
    sent: { reachable: true, toSendS: 0 },
    whileDown: { reachable: false, toSendS: 600 + 1_500 },
    back: { reachable: true, toSendS: 0 },
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: "2026-11-11", seconds: 600 },
    { call: "set", task: "ev:241", day: "2026-11-11", seconds: 0 },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
  ]);
});

test("a refused key is a problem, not Everhour being unreachable", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      const sync = yield* connect;
      ev.revoked = true;
      yield* sync.sync;
      return {
        reachable: (yield* sync.status).reachable,
        lastError: Option.map(yield* sync.connection, (c) => c.lastError),
      };
    }),
  );
  expect(result).toEqual({ reachable: true, lastError: Option.some("Everhour did not accept the API key.") });
});

test("the status lists Everhour's totals of the week from Monday, other tasks' time included, and flags the days that need the user", async () => {
  const ev = everhour();
  ev.lockedDays = ["2026-11-10"];
  const result = await run(
    ev,
    Effect.gen(function* () {
      // A Thursday.
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "m", title: "Team meeting" });
      const sync = yield* connect;
      const before = ms(`${DAY}T08:00`);
      addInEverhour(ev, "ev:241", "2026-11-08", 7_200, before);
      addInEverhour(ev, "ev:241", "2026-11-09", 3_600, before);
      addInEverhour(ev, "ev:ops7", "2026-11-09", 1_800, before);
      yield* entry("e1", "a", "2026-11-10T10:00", "2026-11-10T10:30");
      yield* entry("e2", "m", `${DAY}T10:00`, `${DAY}T10:45`);
      yield* sync.sync;
      yield* sync.sync;
      return (yield* sync.status).week;
    }),
  );
  expect(result).toEqual([
    { day: "2026-11-09", seconds: 5_400, flagged: false },
    { day: "2026-11-10", seconds: 0, flagged: true },
    { day: "2026-11-11", seconds: 0, flagged: false },
    { day: DAY, seconds: 0, flagged: true },
    { day: "2026-11-13", seconds: 0, flagged: false },
  ]);
});

test("a smaller Everhour record is visible even after a successful sync, without sending time again", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      ev.records[0] = { ...ev.records[0]!, seconds: 1200 };
      yield* sync.sync;
      expect((yield* sync.attention).differences).toEqual([
        {
          day: DAY,
          everhourTaskId: "ev:241",
          everhourTaskName: "Dark mode toggle [WEB-241]",
          bookedS: 1800,
          localDayS: 1800,
          everhourDayS: 1200,
          seconds: 1200,
        },
      ]);
      ev.records[0] = { ...ev.records[0]!, seconds: 1800 };
      yield* sync.sync;
      expect((yield* sync.attention).differences).toEqual([]);
      expect(ev.calls).toHaveLength(1);
    }),
  );
});

test("rechecking a historical day separates time moved between tasks from a shorter day without posting time", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      yield* at("2026-12-12T12:00");
      ev.records[0] = { ...ev.records[0]!, seconds: 1200 };
      addInEverhour(ev, "ev:ops7", DAY, 600, ms(`${DAY}T11:00`));
      yield* sync.readHistory(DAY, DAY);
      const moved = (yield* sync.attention).differences;
      expect(moved).toHaveLength(1);
      expect(moved[0]?.localDayS).toBe(1800);
      expect(moved[0]?.everhourDayS).toBe(1800);
      ev.records[0] = { ...ev.records[0]!, seconds: 1080 };
      yield* sync.readHistory(DAY, DAY);
      expect((yield* sync.attention).differences[0]?.everhourDayS).toBe(1680);
      ev.records.splice(0, 1);
      yield* sync.readHistory(DAY, DAY);
      expect((yield* sync.attention).differences[0]?.seconds).toBe(0);
      expect(ev.calls).toHaveLength(1);
    }),
  );
});
