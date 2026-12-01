import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin } from "@/data/Admin";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { StorageGuard } from "@/data/StorageGuard";
import { EverhourSync } from "./EverhourSync";
import {
  addInEverhour,
  at,
  boardTitles,
  connect,
  DAY,
  dayTotals,
  entriesOf,
  entry,
  everhour,
  exec,
  fakeFollower,
  KEY,
  keychain,
  linearTask,
  ms,
  off,
  run,
  savedTimeOff,
  TASKS,
  timesheet,
} from "./testing";

test("time added in Everhour shows in linday and is never sent back; time removed there is not put back", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const added = yield* entriesOf("a");
      // linday's own change goes alone, next to the time from Everhour.
      yield* entry("e2", "a", `${DAY}T10:00`, `${DAY}T10:10`);
      yield* sync.sync;
      const together = yield* entriesOf("a");
      addInEverhour(ev, "ev:241", DAY, 300, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const grown = yield* entriesOf("a");
      // Everhour drops below linday's share, then the record disappears: the
      // time from Everhour goes each time, and nothing is sent.
      ev.records = ev.records.map((r) => ({ ...r, seconds: 1_200 }));
      yield* sync.sync;
      const dropped = yield* entriesOf("a");
      ev.records = ev.records.map((r) => ({ ...r, seconds: 3_000 }));
      yield* sync.sync;
      ev.records = [];
      yield* sync.sync;
      const vanished = yield* entriesOf("a");
      // linday's next change sends only itself, not what Everhour no longer holds.
      yield* entry("e3", "a", `${DAY}T11:00`, `${DAY}T11:05`);
      yield* sync.sync;
      return { added, together, grown, dropped, vanished };
    }),
  );
  const own = [
    { id: "e1", durationMs: 1_800_000, source: "manual" },
    { id: "e2", durationMs: 600_000, source: "manual" },
  ];
  const fromEverhour = { id: `everhour:a:${DAY}`, durationMs: 900_000, source: "integration" };
  expect(result).toEqual({
    added: [own[0]!, fromEverhour],
    together: [...own, fromEverhour],
    grown: [...own, { ...fromEverhour, durationMs: 1_200_000 }],
    dropped: own,
    vanished: own,
  });
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: DAY, seconds: 600 },
    { call: "add", task: "ev:241", day: DAY, seconds: 300 },
  ]);
});

test("an import does not count time from Everhour as linday's", async () => {
  const ev = everhour();
  await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.exportSnapshot, { dryRun: false });
      // After an import the app reloads (a new guard); a change to an imported day sends only the change.
      yield* Ref.set((yield* StorageGuard).replaced, false);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE time_entries SET ended_at_ms = ${ms(`${DAY}T09:35`)}, duration_ms = ${35 * 60_000} WHERE id = 'e1'`;
      yield* sql`UPDATE everhour_bookings SET state = 'dirty' WHERE task_id = 'a'`;
      yield* sync.sync;
    }),
  );
  expect(ev.calls).toEqual([
    { call: "add", task: "ev:241", day: DAY, seconds: 1_800 },
    { call: "add", task: "ev:241", day: DAY, seconds: 300 },
  ]);
});

test("reading history for an account that may not read time off still fills the day totals", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-05-04", 3_600, ms("2026-05-04T18:00"));
      const sync = yield* connect;
      ev.timeOffFails = "forbidden";
      const read = yield* sync.readHistory("2026-05-01", "2026-05-31");
      return { read, may: (yield* dayTotals).filter((row) => row.day.startsWith("2026-05") && row.seconds > 0) };
    }),
  );
  expect(result).toEqual({ read: { days: 31 }, may: [{ day: "2026-05-04", seconds: 3_600 }] });
});

test("the pull keeps Everhour's total of each day it read, time on tasks linday has none for included, and 0 on a day without time", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-11-10", 3 * 3600, ms("2026-11-10T18:00"));
      addInEverhour(ev, "ev:elsewhere", "2026-11-10", 3600, ms("2026-11-10T18:00"));
      // Outside the 14 days the pull reads.
      addInEverhour(ev, "ev:241", "2026-10-29", 3600, ms("2026-10-29T18:00"));
      const sync = yield* connect;
      yield* sync.sync;
      return yield* dayTotals;
    }),
  );
  expect(result.length).toBe(14);
  expect([result[0], result.find((row) => row.day === "2026-11-10"), result.find((row) => row.day === "2026-11-11")]).toEqual([
    { day: "2026-10-30", seconds: 0 },
    { day: "2026-11-10", seconds: 4 * 3600 },
    { day: "2026-11-11", seconds: 0 },
  ]);
});

test("reading history fills Everhour's day totals and time off a month at a time, and only the user's own days", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:241", "2026-05-04", 2 * 3600, ms("2026-05-04T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-06-30", 3600, ms("2026-06-30T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-07-01", 1800, ms("2026-07-01T18:00"));
      ev.timeOff = [off("summer", "2026-06-29", { endDay: "2026-07-03" })];
      const sync = yield* connect;
      ev.timeOffAsked = [];
      const read = yield* sync.readHistory("2026-05-04", "2026-07-02");
      const totals = yield* dayTotals;
      return { read, totals, timeOff: yield* savedTimeOff };
    }),
  );
  const history = result.totals.filter((row) => row.day < "2026-07-03");
  expect({
    read: result.read,
    days: history.length,
    nonZero: history.filter((row) => row.seconds > 0),
    asked: ev.timeOffAsked.slice(0, 3),
    timeOff: result.timeOff,
  }).toEqual({
    read: { days: 60 },
    days: 60,
    nonZero: [
      { day: "2026-05-04", seconds: 7200 },
      { day: "2026-06-30", seconds: 3600 },
      { day: "2026-07-01", seconds: 1800 },
    ],
    asked: [
      { from: "2026-05-04", to: "2026-05-31" },
      { from: "2026-06-01", to: "2026-06-30" },
      { from: "2026-07-01", to: "2026-07-02" },
    ],
    // The entry crossing a month's end is the same one in both months.
    timeOff: ["everhour:summer 2026-06-29 full"],
  });
});

test("a history read that fails writes nothing of that month, and one without a connection asks for none", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      const sync = yield* EverhourSync;
      const unconnected = yield* Effect.flip(sync.readHistory("2026-05-01", "2026-05-31"));
      yield* sync.connect(KEY);
      addInEverhour(ev, "ev:241", "2026-05-04", 3600, ms("2026-05-04T18:00"));
      ev.timeOffFails = "unavailable";
      const failed = yield* Effect.flip(sync.readHistory("2026-05-01", "2026-05-31"));
      const totals = yield* dayTotals;
      return {
        unconnected: unconnected.message,
        failed: failed._tag,
        may: totals.filter((row) => row.day.startsWith("2026-05")),
      };
    }),
  );
  expect(result).toEqual({ unconnected: "Everhour is not connected.", failed: "EverhourError", may: [] });
});

test("time booked in Everhour on work outside the list shows on its day only: not in the backlog, not carried over", async () => {
  const ev = everhour();
  const NEXT = "2026-11-13";
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      addInEverhour(ev, "ev:web2", DAY, 3.5 * 3600, ms(`${DAY}T12:00`));
      addInEverhour(ev, "ev:241", DAY, 600, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      const tasks = yield* sql`SELECT id, title, presence FROM tasks ORDER BY id`;
      const entries = yield* entriesOf("everhour:ev:web2");
      const board = yield* boardTitles(DAY);
      yield* at(`${NEXT}T08:00`);
      yield* exec({ _tag: "DayChange" });
      // Unfinished and on no later day, it would be backlog work if it were listed.
      const backlog = (yield* (yield* Reads).backlog(NEXT)).map((task) => task.title);
      return { tasks, entries, board, backlog, nextDay: yield* boardTitles(NEXT), elsewhere: (yield* sync.attention).elsewhere };
    }),
  );
  expect(result).toEqual({
    tasks: [
      { id: "a", title: "Issue WEB-241", presence: "listed" },
      { id: "everhour:ev:web2", title: "Planning [WEB-2]", presence: "booked" },
    ],
    entries: [{ id: `everhour:everhour:ev:web2:${DAY}`, durationMs: 3.5 * 3_600_000, source: "integration" }],
    board: ["Planning [WEB-2]", "Issue WEB-241"],
    backlog: [],
    // The listed task is carried; the booked one stays on its day.
    nextDay: ["Issue WEB-241"],
    elsewhere: [],
  });
  // Nothing goes back to Everhour: the booked time is Everhour's own.
  expect(ev.calls).toEqual([]);
});

test("time a task booked before it moved to another Everhour task is not taken in again as work outside the list", async () => {
  const ev = everhour();
  const asked: string[][] = [];
  const tasks = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* exec({ _tag: "CreateTask", id: "a", title: "Sprint planning" });
      const sync = yield* connect;
      yield* sync.chooseTask("a", TASKS[3]!);
      yield* exec({ _tag: "Start", taskId: "a" });
      yield* sync.sync;
      yield* at(`${DAY}T09:30`);
      yield* sync.chooseTask("a", TASKS[2]!);
      yield* sync.sync;
      yield* at(`${DAY}T10:00`);
      yield* exec({ _tag: "Pause", taskId: "a" });
      yield* sync.sync;
      yield* sync.sync;
      const sql = yield* SqlClient.SqlClient;
      return yield* sql`SELECT id, presence FROM tasks ORDER BY id`;
    }),
    keychain,
    fakeFollower(asked),
  );
  // Everhour holds the first half hour on WEB-2, and it is linday's own: no booked WEB-2, and Linear is not asked.
  expect(timesheet(ev)).toEqual([
    { task: "ev:web2", day: DAY, seconds: 1_800 },
    { task: "ev:ops7", day: DAY, seconds: 1_800 },
  ]);
  expect({ tasks, asked }).toEqual({ tasks: [{ id: "a", presence: "listed" }], asked: [] });
});

test("time pulled from Everhour is Everhour's: the user cannot edit or delete it, deleting its task takes back only linday's own", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T12:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      yield* entry("e1", "a", `${DAY}T09:00`, `${DAY}T09:30`);
      yield* sync.sync;
      addInEverhour(ev, "ev:241", DAY, 900, ms(`${DAY}T12:00`));
      yield* sync.sync;
      const commands = yield* Commands;
      const pulled = `everhour:a:${DAY}`;
      const refused = [
        yield* Effect.flip(commands.execute({ _tag: "DeleteTimeEntry", entryId: pulled })),
        yield* Effect.flip(
          commands.execute({ _tag: "EditTimeEntry", entryId: pulled, time: { _tag: "Duration", durationMs: 60_000 } }),
        ),
      ].map((error) => error.reason);
      const kept = yield* entriesOf("a");
      yield* exec({ _tag: "DeleteTask", taskId: "a" });
      yield* sync.sync;
      return { refused, kept, after: yield* entriesOf("a") };
    }),
  );
  const owned = {
    _tag: "OwnedByIntegration",
    target: { _tag: "Entry", entryId: `everhour:a:${DAY}` },
    integrationId: "everhour",
  };
  expect(result).toEqual({
    refused: [owned, owned],
    kept: [
      { id: "e1", durationMs: 1_800_000, source: "manual" },
      { id: `everhour:a:${DAY}`, durationMs: 900_000, source: "integration" },
    ],
    after: [],
  });
  // linday took back its own 30 minutes; the 15 added in Everhour stay there.
  expect(timesheet(ev)).toEqual([{ task: "ev:241", day: DAY, seconds: 900 }]);
});
