import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin } from "@/data/Admin";
import { Commands } from "@/data/Commands";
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
  linearTask,
  ms,
  run,
  TASKS,
  timesheet,
} from "./testing";

test("time tracked before connecting counts as booked; later time is sent once, in whole minutes", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", `${DAY}T08:00`, `${DAY}T08:40`);
      const sync = yield* connect;
      yield* sync.sync;
      expect(ev.calls).toEqual([]);

      yield* at(`${DAY}T11:00`);
      yield* entry("e2", "a", `${DAY}T10:00`, `${DAY}T10:24:30`);
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("a session tracked while Everhour is down is sent when it is back", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.down = true;
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      const whileDown = Option.map(yield* sync.connection, (c) => c.lastError);
      yield* at(`${DAY}T09:20`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      ev.down = false;
      yield* sync.sync;
      return { whileDown, after: Option.map(yield* sync.connection, (c) => c.lastError) };
    }),
  );
  expect(result).toEqual({ whileDown: Option.some("Everhour is not available (503)."), after: Option.some(null) });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_200 }]);
});

test("time added in linday while a correction is on its way is sent too", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      const commands = yield* Commands;
      ev.duringAdd = commands
        .execute({
          _tag: "AddTimeEntry",
          id: "e2",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:30`), endedAtMs: ms(`${DAY}T10:40`) },
        })
        .pipe(Effect.orDie, Effect.asVoid);
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
  ]);
});

test("a correction whose answer was lost is found in the record's history, not sent again", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.loseAnswer = ["addTime"];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_500 }]);
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 1_500 }]);
});

test("shortening an entry takes the time back, keeping time added in Everhour meanwhile", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      yield* sync.sync;
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:20`) },
      });
      yield* sync.sync;
      const afterShortening = timesheet(ev);
      // Someone adds 5 minutes in Everhour while linday takes 10 back.
      ev.beforeSet = () => addInEverhour(ev, "ev:241", DAY, 300, ms(`${DAY}T11:00`));
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:10`) },
      });
      yield* sync.sync;
      return { afterShortening, entries: yield* entriesOf("a") };
    }),
  );
  expect(result.afterShortening).toEqual([{ task: "ev:241", day: DAY, seconds: 1_200 }]);
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "set", task: "ev:241", day: DAY, seconds: 1_200 },
    { call: "set", task: "ev:241", day: DAY, seconds: 600 },
    { call: "set", task: "ev:241", day: DAY, seconds: 900 },
  ]);
  // linday shows Everhour's total: its own 10 minutes and the 5 added there.
  expect(result.entries).toEqual([
    { id: "e1", durationMs: 600_000, source: "manual" },
    { id: `everhour:a:${DAY}`, durationMs: 300_000, source: "integration" },
  ]);
});

test("a day locked for a reason that can lift is sent again after 1, 2, 4 ... hours and at once on Sync now, until Everhour takes it", async () => {
  const ev = everhour();
  ev.lockedDays = ["2026-11-10"];
  const add = { call: "add", task: "ev:241", day: "2026-11-10", seconds: 1800 } as const;
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-11-10T10:00", "2026-11-10T10:30");
      const triesAt = Effect.fnUntraced(function* (local: string) {
        yield* at(local);
        yield* sync.sync;
        return ev.refused.length;
      });
      expect(yield* triesAt(`${DAY}T09:00`)).toBe(1);
      expect((yield* sync.attention).refused).toEqual([
        {
          taskId: "a",
          title: "Issue WEB-241",
          day: "2026-11-10",
          bookedS: 0,
          state: "refused",
          note: "Everhour has locked this day: This time is locked, check team permissions.",
          localMs: 1_800_000,
          retryAtMs: ms(`${DAY}T10:00`),
        },
      ]);
      expect([
        yield* triesAt(`${DAY}T09:59`),
        yield* triesAt(`${DAY}T10:00`),
        yield* triesAt(`${DAY}T11:59`),
        yield* triesAt(`${DAY}T12:00`),
        yield* triesAt(`${DAY}T15:59`),
        yield* triesAt(`${DAY}T16:00`),
      ]).toEqual([1, 2, 2, 3, 3, 4]);
      yield* at(`${DAY}T16:30`);
      yield* sync.syncAll;
      expect(ev.refused).toEqual([add, add, add, add, add]);

      // Unlocked in Everhour: sent when its wait (16 hours after the fifth refusal) is over.
      ev.lockedDays = [];
      expect(yield* triesAt(`${DAY}T17:00`)).toBe(5);
      expect(ev.calls).toEqual([]);
      yield* triesAt("2026-11-13T08:30");
      expect([ev.calls, yield* bookings, (yield* sync.attention).refused]).toEqual([
        [add],
        [{ taskId: "a", day: "2026-11-10", bookedS: 1800, state: "synced" }],
        [],
      ]);
    }),
  );
});

test("a day the team's policy has closed is refused once and not sent again by itself, also not on Sync now; Try again sends it", async () => {
  const ev = everhour();
  ev.closedBefore = "2026-11-01";
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-10-30T10:00", "2026-10-30T10:30");
      yield* sync.sync;
      yield* at("2026-11-14T09:00");
      yield* sync.sync;
      yield* sync.syncAll;
      expect([ev.refused.length, (yield* sync.attention).refused]).toEqual([
        1,
        [
          {
            taskId: "a",
            title: "Issue WEB-241",
            day: "2026-10-30",
            bookedS: 0,
            state: "refused",
            note: "Everhour no longer takes changes on this day: This time entry is too old for editing according to your team policy",
            localMs: 1_800_000,
            retryAtMs: null,
          },
        ],
      ]);
      yield* sync.resolve("a", "2026-10-30", "retry");
      yield* sync.sync;
      expect([ev.refused.length, ev.calls, yield* bookings]).toEqual([
        2,
        [],
        [{ taskId: "a", day: "2026-10-30", bookedS: 0, state: "refused" }],
      ]);
    }),
  );
});

test("time taken back from a record the team's policy has closed is not asked for and not tried again", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at("2026-10-30T11:00");
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-10-30T10:00", "2026-10-30T10:30");
      yield* sync.sync;
      // November: October is closed now.
      yield* at(`${DAY}T09:00`);
      ev.closedBefore = "2026-11-01";
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms("2026-10-30T10:00"), endedAtMs: ms("2026-10-30T10:10") },
      });
      yield* sync.sync;
      yield* at("2026-11-14T09:00");
      yield* sync.sync;
      expect([ev.calls, ev.refused, yield* bookings]).toEqual([
        [{ call: "add", task: "ev:241", day: "2026-10-30", seconds: 1800 }],
        [],
        [{ taskId: "a", day: "2026-10-30", bookedS: 1800, state: "refused" }],
      ]);
      expect((yield* sync.attention).refused.map((day) => [day.note, day.retryAtMs])).toEqual([
        ["Everhour no longer takes changes on this day: locked (date)", null],
      ]);
    }),
  );
});

test("an import while a correction is on its way stops the sync: it writes nothing into the imported data", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const admin = yield* Admin;
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      // The backup holds the entry; importing it counts the entry as booked already.
      ev.duringAdd = Effect.flatMap(admin.exportSnapshot, (backup) => admin.importSnapshot(backup, { dryRun: false })).pipe(
        Effect.orDie,
        Effect.asVoid,
      );
      const exit = yield* Effect.exit(sync.sync);
      return {
        interrupted: Exit.hasInterrupts(exit),
        bookings: yield* bookings,
        outcome: yield* sql`SELECT last_sync_at_ms, last_error FROM integration_connections`,
      };
    }),
  );
  expect(result).toEqual({
    interrupted: true,
    // Not counted twice: the late settle of the correction would add the 30 minutes again.
    bookings: [{ taskId: "a", day: DAY, bookedS: 1_800, state: "synced" }],
    outcome: [{ lastSyncAtMs: null, lastError: null }],
  });
  expect(ev.calls).toEqual([{ call: "add", task: "ev:241", day: DAY, seconds: 1_800 }]);
});

test("deleting a task takes its time back from Everhour", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:30`);
      yield* sync.sync;
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 0 }]);
});

test("time taken back after a task moved to another Everhour task comes off where it was booked; new time goes to the new one", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", "2026-11-05T09:00", "2026-11-05T10:00");
      yield* sync.sync;
      addInEverhour(ev, "ev:ops7", "2026-11-05", 7_200, ms("2026-11-05T18:00"));
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms("2026-11-05T09:00"), endedAtMs: ms("2026-11-05T09:30") },
      });
      yield* entry("e2", "a", `${DAY}T09:00`, `${DAY}T09:20`);
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: "2026-11-05", seconds: 3_600 },
    { call: "set", task: "ev:241", day: "2026-11-05", seconds: 1_800 },
    { call: "add", task: "ev:ops7", day: DAY, seconds: 1_200 },
  ]);
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: "2026-11-05", seconds: 1_800 },
    { task: "ev:ops7", day: "2026-11-05", seconds: 7_200 },
    { task: "ev:ops7", day: DAY, seconds: 1_200 },
  ]);
});

test("time counted as booked at the first connection is taken back from the Everhour task it booked to then, not the one chosen later", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      yield* entry("e1", "a", "2026-11-05T09:00", "2026-11-05T10:00");
      // Tracked before linday was connected, so already in Everhour, where linday matches it by key.
      addInEverhour(ev, "ev:241", "2026-11-05", 3_600, ms("2026-11-05T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-11-05", 7_200, ms("2026-11-05T18:00"));
      const sync = yield* connect;
      yield* entry("e2", "a", `${DAY}T09:00`, `${DAY}T09:20`);
      yield* sync.sync;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* exec({ _tag: "DeleteTimeEntry", entryId: "e1" });
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: "2026-11-05", seconds: 0 },
    { task: "ev:ops7", day: "2026-11-05", seconds: 7_200 },
    { task: "ev:241", day: DAY, seconds: 1_200 },
  ]);
});

test("time to take back that was booked to two Everhour tasks comes off both, each its own part", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T07:00`, `${DAY}T07:30`);
      yield* sync.sync;
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* entry("e2", "a", `${DAY}T08:00`, `${DAY}T08:20`);
      yield* sync.sync;
      // Others' time on the new Everhour task stays where it is.
      addInEverhour(ev, "ev:ops7", DAY, 900, ms(`${DAY}T08:30`));
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
      return (yield* bookings).filter((row) => row.taskId === "a");
    }),
  );
  expect(timesheet(ev)).toEqual([
    { task: "ev:241", day: DAY, seconds: 0 },
    { task: "ev:ops7", day: DAY, seconds: 900 },
  ]);
  expect(result).toEqual([{ taskId: "a", day: DAY, bookedS: 0, state: "synced" }]);
});

test("a lost answer that the record's history cannot settle is not sent again: the user checks the day", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      ev.loseAnswer = ["addTime"];
      ev.dropHistory = true;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
      // A later change on the day does not send it either.
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:26`) },
      });
      yield* sync.syncAll;
      const asked = (yield* sync.attention).refused.map((day) => ({ day: day.day, note: day.note, retryAtMs: day.retryAtMs }));
      // The user finds the 25 minutes in Everhour: Leave it. The next change sends only itself.
      yield* sync.resolve("a", DAY, "accept");
      yield* exec({
        _tag: "EditTimeEntry",
        entryId: "e1",
        time: { _tag: "Interval", startedAtMs: ms(`${DAY}T10:00`), endedAtMs: ms(`${DAY}T10:36`) },
      });
      ev.dropHistory = false;
      yield* sync.sync;
      // Everhour's time shown meanwhile beyond linday's share goes again, which the next sync compares.
      yield* sync.sync;
      return { asked, bookings: yield* bookings };
    }),
  );
  expect(result).toEqual({
    asked: [
      {
        day: DAY,
        note: "Linday cannot tell whether Everhour got its last change of this day (+25 min). Check the day in Everhour: if the change is there, choose Leave it; if not, Try again.",
        retryAtMs: null,
      },
    ],
    bookings: [{ taskId: "a", day: DAY, bookedS: 2_160, state: "synced" }],
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
  ]);
});

test("a lost change the user did not find in Everhour is sent again on Try again, once", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e0", "a", `${DAY}T09:00`, `${DAY}T09:10`);
      yield* sync.sync;
      ev.loseRequest = ["addTime"];
      ev.dropHistory = true;
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* sync.sync;
      const asked = (yield* sync.attention).refused.length;
      yield* sync.resolve("a", DAY, "retry");
      yield* sync.sync;
      yield* sync.sync;
      expect(asked).toBe(1);
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:241", day: DAY, seconds: 1_500 },
  ]);
});

test("a correction lost on its way is sent again, also when the user added as much by hand just before", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T11:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:241", DAY, 1_500, ms(`${DAY}T10:58`));
      ev.loseRequest = ["addTime"];
      yield* entry("e1", "a", `${DAY}T10:00`, `${DAY}T10:25`);
      yield* sync.sync;
      yield* at(`${DAY}T11:01`);
      yield* sync.sync;
    }),
  );
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 3_000 }]);
});
