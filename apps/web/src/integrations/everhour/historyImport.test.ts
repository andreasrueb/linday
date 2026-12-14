import { expect, test } from "bun:test";
import { SqliteMigrator } from "@effect/sql-sqlite-wasm";
import { evenSchedule } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin } from "@/data/Admin";
import { Commands } from "@/data/Commands";
import { migrations } from "@/data/migrations";
import type { EverhourSync } from "./EverhourSync";
import type { ImportStarted } from "./model";
import {
  addInEverhour,
  at,
  connect,
  DAY,
  entry,
  everhour,
  exec,
  fakeFollower,
  keychain,
  linearTask,
  ms,
  OTHER,
  OTHER_KEY,
  run,
  TASKS,
} from "./testing";

/*
 * The history import over the fake Everhour. Today is Thursday 2026-11-12, so
 * the pull reads from 2026-10-30 and an import ends on 2026-10-29 at the
 * latest. The schedule: 8 hours Monday to Friday from 8:00, with a break at
 * 12:00 for 30 minutes.
 */

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");
const clock = (msValue: number) => DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(msValue, { timeZone: zone })).slice(0, 16);

const schedule = exec({
  _tag: "SetWorkSchedule",
  schedule: evenSchedule({
    effectiveFrom: "2026-01-01",
    weeklyMinutes: 2400,
    workdays: ["mon", "tue", "wed", "thu", "fri"],
    breakMinutes: 30,
    startMinutes: 480,
    breakStartMinutes: 720,
  }),
});

/** Every entry by day and start, as `id task from–to` (the import's id as `<import>`), or `+duration` for a duration-only one. */
const entries = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    taskId: string;
    startedAtMs: number | null;
    endedAtMs: number | null;
    durationMs: number;
    source: string;
  }>`SELECT id, task_id, started_at_ms, ended_at_ms, duration_ms, source FROM time_entries
    ORDER BY day, started_at_ms, id`;
  return rows.map((row) => {
    const id = row.id.replace(/^everhour:import:[^:]+:/, "everhour:import:<import>:");
    const time =
      row.startedAtMs === null || row.endedAtMs === null
        ? `+${row.durationMs / 60_000}min`
        : `${clock(row.startedAtMs)}-${clock(row.endedAtMs).slice(11)}`;
    return `${id} ${row.taskId} ${time} ${row.source}`;
  });
});

const tasks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ id: string; presence: string }>`SELECT id, presence FROM tasks ORDER BY id`;
});

const links = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ taskId: string; everhourTaskId: string }>`
    SELECT task_id, everhour_task_id FROM everhour_task_links ORDER BY task_id`;
});

const daysOf = Effect.fnUntraced(function* (taskId: string) {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ day: string }>`SELECT day FROM task_days WHERE task_id = ${taskId} ORDER BY day`).map((row) => row.day);
});

/** Starts an import from `from` and writes every month of it. */
const importAll = Effect.fnUntraced(function* (sync: EverhourSync["Service"], from: string) {
  const started: ImportStarted = yield* sync.beginImport(from);
  for (const _ of started.months) yield* sync.importMonth(started.id);
  return started;
});

test("an import lays Everhour's past days out on the clock, a month at a time, and nothing goes back to Everhour", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      yield* linearTask("a", "WEB-241");
      // A working day, and a Saturday, which has no hours: it starts at the usual start without a break.
      addInEverhour(ev, "ev:241", "2026-09-30", 3 * 3600, ms("2026-09-30T18:00"));
      addInEverhour(ev, "ev:ops7", "2026-09-30", 5 * 3600, ms("2026-09-30T18:00"));
      addInEverhour(ev, "ev:241", "2026-10-03", 3600, ms("2026-10-03T18:00"));
      const sync = yield* connect;
      const started = yield* sync.beginImport("2026-09-29");
      const first = yield* sync.importMonth(started.id);
      const second = yield* sync.importMonth(started.id);
      const imported = yield* entries;
      yield* sync.sync;
      const afterSync = yield* entries;
      const made = { tasks: yield* tasks, links: yield* links };
      const listed = (yield* sync.imports).imports;
      yield* sync.undoImport(started.id);
      yield* sync.sync;
      return {
        months: started.months,
        progress: [first, second].map(({ state, monthsDone, monthsTotal, days, entries, seconds, tasksMade }) => ({
          state,
          monthsDone,
          monthsTotal,
          days,
          entries,
          seconds,
          tasksMade,
        })),
        imported,
        afterSync,
        made,
        listed: listed.map((row) => row.id === started.id),
        undone: { entries: yield* entries, tasks: yield* tasks, links: yield* links, days: yield* daysOf("a") },
        imports: (yield* sync.imports).imports,
      };
    }),
  );
  const imported = [
    "everhour:import:<import>:ev:ops7:2026-09-30:0 everhour:ev:ops7 2026-09-30T08:00-12:00 integration",
    "everhour:import:<import>:ev:ops7:2026-09-30:1 everhour:ev:ops7 2026-09-30T12:30-13:30 integration",
    "everhour:import:<import>:ev:241:2026-09-30:0 a 2026-09-30T13:30-16:30 integration",
    "everhour:import:<import>:ev:241:2026-10-03:0 a 2026-10-03T08:00-09:00 integration",
  ];
  expect(result).toEqual({
    months: [
      { from: "2026-09-29", to: "2026-09-30" },
      { from: "2026-10-01", to: "2026-10-29" },
    ],
    progress: [
      { state: "running", monthsDone: 1, monthsTotal: 2, days: 1, entries: 3, seconds: 8 * 3600, tasksMade: 1 },
      { state: "done", monthsDone: 2, monthsTotal: 2, days: 2, entries: 4, seconds: 9 * 3600, tasksMade: 1 },
    ],
    imported,
    // The pull reads only recent days: it leaves the import's entries as they are.
    afterSync: imported,
    made: {
      tasks: [
        { id: "a", presence: "listed" },
        { id: "everhour:ev:ops7", presence: "booked" },
      ],
      links: [
        { taskId: "a", everhourTaskId: "ev:241" },
        { taskId: "everhour:ev:ops7", everhourTaskId: "ev:ops7" },
      ],
    },
    listed: [true],
    // Undo takes back the entries, the days they put "a" on, the booked task and both task choices it made.
    undone: { entries: [], tasks: [{ id: "a", presence: "listed" }], links: [], days: [] },
    imports: [],
  });
  // Neither the import nor its undo, nor the syncs after them, wrote anything to Everhour.
  expect({ calls: ev.calls, refused: ev.refused }).toEqual({ calls: [], refused: [] });
});

test("the preview writes nothing, says how each Everhour task is matched, and the import then writes what it said", async () => {
  const ev = everhour();
  const asked: string[][] = [];
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      yield* linearTask("a", "WEB-241");
      yield* exec({ _tag: "CreateTask", id: "c", title: "Content work" });
      yield* exec({ _tag: "CreateTask", id: "s1", title: "Standup one" });
      yield* exec({ _tag: "CreateTask", id: "s2", title: "Standup two" });
      // A task once made for an Everhour task, which the user has since set never to book.
      yield* exec({ _tag: "CreateTask", id: "everhour:ev:gone", title: "Gone" });
      const sync = yield* connect;
      yield* sync.chooseTask("c", TASKS[1]!);
      yield* sync.chooseTask("s1", TASKS[2]!);
      yield* sync.chooseTask("s2", TASKS[2]!);
      yield* sync.chooseTask("everhour:ev:gone", null);
      const day = "2026-10-06";
      addInEverhour(ev, "ev:241", day, 2 * 3600, ms(`${day}T18:00`));
      addInEverhour(ev, "ev:24", day, 3600, ms(`${day}T18:00`));
      addInEverhour(ev, "ev:ops7", day, 1800, ms(`${day}T18:00`));
      addInEverhour(ev, "ev:web2", day, 1200, ms(`${day}T18:00`));
      addInEverhour(ev, "ev:elsewhere", day, 600, ms(`${day}T18:00`));
      addInEverhour(ev, "ev:gone", day, 300, ms(`${day}T18:00`));
      // A day with time only on a task several linday tasks book to, and time without a task.
      addInEverhour(ev, "ev:ops7", "2026-10-07", 900, ms("2026-10-07T18:00"));
      ev.records.push({ ...ev.records[0]!, id: 9_999, taskId: null as unknown as string, day: "2026-10-08", seconds: 1500 });
      const state = Effect.gen(function* () {
        return { entries: yield* entries, tasks: yield* tasks, links: yield* links, imports: (yield* sync.imports).imports };
      });
      const before = yield* state;
      const preview = yield* sync.previewImport("2026-10-01");
      const unchanged = yield* state;
      const askedBefore = asked.length;
      const started = yield* importAll(sync, "2026-10-01");
      const done = (yield* sync.imports).imports.find((row) => row.id === started.id)!;
      return { preview, before, unchanged, askedBefore, done };
    }),
    keychain,
    fakeFollower(asked),
  );
  expect(result.preview).toEqual({
    from: "2026-10-01",
    to: "2026-10-29",
    days: 1,
    seconds: 2 * 3600 + 3600 + 1200 + 600,
    entries: 4,
    newTasks: 2,
    skippedDays: [
      { day: "2026-10-07", seconds: 900, reason: "skippedTasks" },
      { day: "2026-10-08", seconds: 1500, reason: "skippedTasks" },
    ],
    withoutTaskSeconds: 1500,
    tasks: [
      { everhourTaskId: "ev:241", everhourTaskName: TASKS[0]!.name, match: "key", seconds: 7200, taskTitle: "Issue WEB-241" },
      { everhourTaskId: "ev:24", everhourTaskName: TASKS[1]!.name, match: "link", seconds: 3600, taskTitle: "Content work" },
      { everhourTaskId: "ev:ops7", everhourTaskName: TASKS[2]!.name, match: "ambiguous", seconds: 2700, taskTitle: null },
      { everhourTaskId: "ev:web2", everhourTaskName: TASKS[3]!.name, match: "follow", seconds: 1200, taskTitle: null },
      { everhourTaskId: "ev:elsewhere", everhourTaskName: "ev:elsewhere", match: "new", seconds: 600, taskTitle: null },
      { everhourTaskId: "ev:gone", everhourTaskName: "ev:gone", match: "unlinked", seconds: 300, taskTitle: null },
    ],
  });
  // The preview neither wrote nor asked Linear for an issue; the import did, and wrote what the preview said.
  expect({
    same: result.unchanged,
    askedBefore: result.askedBefore,
    asked,
    done: {
      days: result.done.days,
      entries: result.done.entries,
      seconds: result.done.seconds,
      tasksMade: result.done.tasksMade,
    },
  }).toEqual({
    same: result.before,
    askedBefore: 0,
    asked: [["WEB-2"]],
    done: { days: 1, entries: 4, seconds: result.preview.seconds, tasksMade: 1 },
  });
});

test("a stopped import keeps its months; running it again fills only the rest; undo takes back only its own import", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      yield* linearTask("a", "WEB-241");
      addInEverhour(ev, "ev:241", "2026-09-30", 3600, ms("2026-09-30T18:00"));
      addInEverhour(ev, "ev:241", "2026-10-05", 7200, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      const first = yield* sync.beginImport("2026-09-01");
      yield* sync.importMonth(first.id);
      yield* sync.cancelImport(first.id);
      const stopped = yield* sync.importMonth(first.id);
      const afterStop = yield* entries;
      const second = yield* importAll(sync, "2026-09-01");
      const both = yield* entries;
      yield* sync.undoImport(second.id);
      const afterUndo = yield* entries;
      return { stopped: { state: stopped.state, monthsDone: stopped.monthsDone }, afterStop, both, afterUndo };
    }),
  );
  const september = "everhour:import:<import>:ev:241:2026-09-30:0 a 2026-09-30T08:00-09:00 integration";
  const october = "everhour:import:<import>:ev:241:2026-10-05:0 a 2026-10-05T08:00-10:00 integration";
  expect(result).toEqual({
    stopped: { state: "cancelled", monthsDone: 1 },
    afterStop: [september],
    both: [september, october],
    afterUndo: [september],
  });
});

test("undo keeps what was used since: the user's time, the task it went on and its task choice", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      addInEverhour(ev, "ev:ops7", "2026-10-05", 3600, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      const started = yield* importAll(sync, "2026-10-01");
      // The user tracks time on the booked task the import made.
      yield* (yield* Commands).execute({
        _tag: "AddTimeEntry",
        id: "mine",
        taskId: "everhour:ev:ops7",
        time: { _tag: "Interval", startedAtMs: ms(`${DAY}T08:00`), endedAtMs: ms(`${DAY}T08:30`) },
      });
      yield* sync.undoImport(started.id);
      return { entries: yield* entries, tasks: yield* tasks, links: yield* links, days: yield* daysOf("everhour:ev:ops7") };
    }),
  );
  expect(result).toEqual({
    entries: [`mine everhour:ev:ops7 ${DAY}T08:00-08:30 manual`],
    tasks: [{ id: "everhour:ev:ops7", presence: "booked" }],
    links: [{ taskId: "everhour:ev:ops7", everhourTaskId: "ev:ops7" }],
    days: [DAY],
  });
});

test("undo, then the same import again, gives the same entries", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      yield* linearTask("a", "WEB-241");
      addInEverhour(ev, "ev:241", "2026-10-05", 3 * 3600, ms("2026-10-05T18:00"));
      addInEverhour(ev, "ev:elsewhere", "2026-10-05", 2 * 3600, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      const first = yield* importAll(sync, "2026-10-01");
      const once = { entries: yield* entries, tasks: yield* tasks, links: yield* links };
      yield* sync.undoImport(first.id);
      yield* importAll(sync, "2026-10-01");
      return { once, again: { entries: yield* entries, tasks: yield* tasks, links: yield* links } };
    }),
  );
  expect(result.once.entries.length).toBe(3);
  expect(result.again).toEqual(result.once);
});

test("a day linday got time on after the import started is left as it is", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* schedule;
      yield* linearTask("a", "WEB-241");
      addInEverhour(ev, "ev:241", "2026-10-05", 3600, ms("2026-10-05T18:00"));
      addInEverhour(ev, "ev:241", "2026-10-06", 3600, ms("2026-10-06T18:00"));
      const sync = yield* connect;
      const started = yield* sync.beginImport("2026-10-01");
      yield* entry("own", "a", "2026-10-06T14:00", "2026-10-06T14:20");
      const done = yield* sync.importMonth(started.id);
      return { entries: yield* entries, days: done.days };
    }),
  );
  expect(result).toEqual({
    entries: [
      "everhour:import:<import>:ev:241:2026-10-05:0 a 2026-10-05T08:00-09:00 integration",
      "own a 2026-10-06T14:00-14:20 manual",
    ],
    days: 1,
  });
});

test("a month Everhour cannot answer writes nothing of it, and the next try writes it whole", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:ops7", "2026-10-05", 3600, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      const started = yield* sync.beginImport("2026-10-01");
      ev.down = true;
      const failed = yield* Effect.flip(sync.importMonth(started.id));
      const after = { entries: yield* entries, tasks: yield* tasks, monthsDone: (yield* sync.imports).imports[0]!.monthsDone };
      ev.down = false;
      const done = yield* sync.importMonth(started.id);
      return { failed: failed._tag, after, done: { state: done.state, entries: (yield* entries).length } };
    }),
  );
  expect(result).toEqual({
    failed: "EverhourError",
    after: { entries: [], tasks: [], monthsDone: 0 },
    done: { state: "done", entries: 1 },
  });
});

test("an import ends before linday's own time and before the pull's days; a start after that is refused", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      const empty = (yield* sync.imports).lastDay;
      yield* entry("own", "a", "2026-10-20T09:00", "2026-10-20T10:00");
      const withTime = (yield* sync.imports).lastDay;
      const refused = yield* Effect.flip(sync.beginImport("2026-10-20"));
      return { empty, withTime, refused: refused._tag, imports: (yield* sync.imports).imports };
    }),
  );
  expect(result).toEqual({ empty: "2026-10-29", withTime: "2026-10-19", refused: "EverhourImportRefused", imports: [] });
});

test("the pull never touches an import's entry, even on a day it reads", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      const sync = yield* connect;
      // An imported entry where the pull reads (an import never writes one there): Everhour has no record of the day.
      yield* (yield* Commands).execute(
        {
          _tag: "AddTimeEntry",
          id: "everhour:import:x:ev:241:2026-11-10:0",
          taskId: "a",
          time: { _tag: "Interval", startedAtMs: ms("2026-11-10T08:00"), endedAtMs: ms("2026-11-10T09:00") },
        },
        { _tag: "Integration", integrationId: "everhour" },
      );
      yield* sync.sync;
      return yield* entries;
    }),
  );
  expect(result).toEqual(["everhour:import:<import>:ev:241:2026-11-10:0 a 2026-11-10T08:00-09:00 integration"]);
});

test("0012 adds the import tables to data written before it, which an import then fills beside the pulled time", async () => {
  const ev = everhour();
  const before0012: Migrator.Loader = Effect.map(migrations, (all) => all.filter(([id]) => id <= 11));
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      yield* linearTask("a", "WEB-241");
      addInEverhour(ev, "ev:241", "2026-11-10", 3600, ms("2026-11-10T18:00"));
      addInEverhour(ev, "ev:241", "2026-10-05", 1800, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      yield* sync.sync;
      const pulled = yield* entries;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      yield* importAll(sync, "2026-10-01");
      return { applied: applied.map(([id]) => id), pulled, after: yield* entries };
    }),
    keychain,
    Layer.empty,
    before0012,
  );
  expect(result).toEqual({
    applied: [12, 13],
    pulled: ["everhour:a:2026-11-10 a +60min integration"],
    after: [
      "everhour:import:<import>:ev:241:2026-10-05:0 a 2026-10-05T09:00-09:30 integration",
      "everhour:a:2026-11-10 a +60min integration",
    ],
  });
});

test("after a backup is restored an import can no longer be undone as one: it is no longer listed, its entries stay", async () => {
  const ev = everhour();
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:ops7", "2026-10-05", 3600, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      yield* importAll(sync, "2026-10-01");
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.exportSnapshot, { dryRun: false });
      const sql = yield* SqlClient.SqlClient;
      return {
        imports: yield* sql`SELECT id FROM everhour_imports`,
        made: yield* sql`SELECT task_id FROM everhour_import_made`,
        entries: yield* entries,
      };
    }),
  );
  expect(result).toEqual({
    imports: [],
    made: [],
    entries: ["everhour:import:<import>:ev:ops7:2026-10-05:0 everhour:ev:ops7 2026-10-05T09:00-10:00 integration"],
  });
});

test("starting clean with another account removes the imports of the one before, with their entries", async () => {
  const ev = everhour();
  ev.users[OTHER_KEY] = { id: OTHER, name: "Other User", teamName: "Acme" };
  const result = await run(
    ev,
    Effect.gen(function* () {
      yield* at(`${DAY}T09:00`);
      addInEverhour(ev, "ev:ops7", "2026-10-05", 3600, ms("2026-10-05T18:00"));
      const sync = yield* connect;
      yield* importAll(sync, "2026-10-01");
      yield* sync.disconnect;
      yield* sync.connect(OTHER_KEY, { startClean: true });
      return { imports: (yield* sync.imports).imports, entries: yield* entries };
    }),
  );
  expect(result).toEqual({ imports: [], entries: [] });
});
