import { expect, test } from "bun:test";
import type { Command } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin, type Snapshot } from "./Admin";
import { Commands } from "./Commands";
import { runTest, setLocalTime } from "./testing";

const run = Effect.fn("run")(function* (commands: ReadonlyArray<Command>) {
  for (const command of commands) yield* (yield* Commands).execute(command);
});

const schedule = {
  effectiveFrom: "1970-01-01",
  monMinutes: 504,
  tueMinutes: 504,
  wedMinutes: 504,
  thuMinutes: 504,
  friMinutes: 504,
  satMinutes: 0,
  sunMinutes: 0,
  breakMinutes: 45,
  startMinutes: null,
  breakStartMinutes: null,
  fullTimeMinutes: 2520,
};

/** A small day of use: a labelled task worked on and finished, one planned, 42 hours a week. */
const seed = Effect.gen(function* () {
  yield* setLocalTime("2026-11-03T09:00");
  yield* run([
    { _tag: "CreateTask", id: "a", title: "Backed up", estimateMinutes: 30 },
    { _tag: "CreateTask", id: "b", title: "Planned" },
    { _tag: "CreateLabel", id: "l1", name: "work", color: "#f00" },
    { _tag: "SetLabels", taskId: "a", labelIds: ["l1"] },
    { _tag: "Plan", taskId: "b", day: "2026-11-04" },
    { _tag: "SetWorkSchedule", schedule },
    { _tag: "SetBalanceStart", start: { firstDay: "2026-11-01", openingMinutes: 1110, note: "HR statement" } },
    { _tag: "SaveBalanceCorrection", correction: { id: "c1", day: "2026-11-02", minutes: -600, note: "Paid out" } },
    { _tag: "SetDayChecked", day: "2026-11-02", checked: true },
    {
      _tag: "SaveTimeOff",
      id: "t1",
      startDay: "2026-11-02",
      endDay: "2026-11-02",
      portion: "full",
      minutes: null,
      kind: "Public holiday",
    },
    { _tag: "Start", taskId: "a" },
  ]);
  yield* setLocalTime("2026-11-03T09:30");
  yield* run([{ _tag: "Finish", taskId: "a" }]);
});

const exportedJson = () =>
  runTest(
    Effect.gen(function* () {
      yield* seed;
      return (yield* (yield* Admin).exportJson).json;
    }),
  );

test("an exported backup imports into an empty database unchanged", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const imported = yield* admin.importSnapshot(snapshot, { dryRun: false });
      return { imported, snapshot, again: yield* admin.exportSnapshot };
    }),
  );
  expect(result.imported.insertedCounts).toEqual({
    labels: 1,
    tasks: 2,
    task_labels: 1,
    task_days: 2,
    time_entries: 1,
    task_transitions: 2,
    work_schedules: 1,
    balance_start: 1,
    balance_corrections: 1,
    balance_checked_days: 1,
    time_off: 1,
  });
  expect(result.again.workSchedules).toEqual([schedule]);
  expect([result.again.balanceStart, result.again.balanceCorrections, result.again.balanceCheckedDays]).toEqual([
    [{ id: 1, firstDay: "2026-11-01", openingMinutes: 1110, note: "HR statement" }],
    [{ id: "c1", day: "2026-11-02", minutes: -600, note: "Paid out" }],
    [{ day: "2026-11-02" }],
  ]);
  expect(result.again.timeOff).toEqual([
    {
      source: "linday",
      sourceId: "t1",
      startDay: "2026-11-02",
      endDay: "2026-11-02",
      portion: "full",
      minutes: null,
      weekends: "include",
      kind: "Public holiday",
      note: null,
    },
  ]);
  expect({ ...result.again, exportedAtMs: 0 }).toEqual({ ...result.snapshot, exportedAtMs: 0 });
});

test("after an import every command is refused until the app reloads", async () => {
  const json = await exportedJson();
  const reason = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.parseSnapshot(json), { dryRun: false });
      const error = yield* Effect.flip((yield* Commands).execute({ _tag: "CreateTask", id: "late", title: "Too late" }));
      return error.reason;
    }),
  );
  expect(reason).toEqual({ _tag: "StorageReplaced" });
});

test("a dry run reports the counts and changes nothing", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* run([{ _tag: "CreateTask", id: "kept", title: "Kept" }]);
      const admin = yield* Admin;
      const dry = yield* admin.importSnapshot(yield* admin.parseSnapshot(json), { dryRun: true });
      const titles = yield* sql`SELECT title FROM tasks`;
      // Commands still run: nothing was replaced.
      yield* run([{ _tag: "CreateTask", id: "after", title: "After" }]);
      return { dry, titles };
    }),
  );
  expect(result).toEqual({
    dry: {
      dryRun: true,
      deletedCounts: {
        labels: 0,
        tasks: 1,
        task_labels: 0,
        task_days: 0,
        time_entries: 0,
        task_transitions: 0,
        work_schedules: 0,
        balance_start: 0,
        balance_corrections: 0,
        balance_checked_days: 0,
        time_off: 0,
      },
      insertedCounts: {
        labels: 1,
        tasks: 2,
        task_labels: 1,
        task_days: 2,
        time_entries: 1,
        task_transitions: 2,
        work_schedules: 1,
        balance_start: 1,
        balance_corrections: 1,
        balance_checked_days: 1,
        time_off: 1,
      },
    },
    titles: [{ title: "Kept" }],
  });
});

test("an import replaces the user's time off and keeps the integration's; twice is the same as once", async () => {
  const json = await exportedJson();
  const everhour = { _tag: "Integration", integrationId: "everhour" } as const;
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const commands = yield* Commands;
      yield* setLocalTime("2026-11-20T09:00");
      yield* commands.execute(
        {
          _tag: "ReplaceTimeOff",
          source: "everhour",
          from: "2026-11-01",
          to: "2026-11-30",
          entries: [
            {
              sourceId: "1",
              startDay: "2026-11-02",
              endDay: "2026-11-02",
              portion: "half",
              minutes: null,
              weekends: "skip",
              kind: "Vacation",
              note: null,
            },
          ],
        },
        everhour,
      );
      // Entered after the backup was written: the import takes it back out.
      yield* run([
        {
          _tag: "SaveTimeOff",
          id: "t2",
          startDay: "2026-11-13",
          endDay: "2026-11-13",
          portion: "full",
          minutes: null,
          kind: "Vacation",
        },
      ]);
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const first = yield* admin.importSnapshot(snapshot, { dryRun: false });
      const afterFirst = yield* sql`SELECT source, source_id, start_day FROM time_off ORDER BY source, source_id`;
      const second = yield* admin.importSnapshot(snapshot, { dryRun: false });
      const afterSecond = yield* sql`SELECT source, source_id, start_day FROM time_off ORDER BY source, source_id`;
      return {
        counts: [first, second].map((r) => [r.deletedCounts.time_off, r.insertedCounts.time_off]),
        afterFirst,
        same: afterSecond,
      };
    }),
  );
  const rows = [
    { source: "everhour", sourceId: "1", startDay: "2026-11-02" },
    { source: "linday", sourceId: "t1", startDay: "2026-11-02" },
  ];
  expect(result).toEqual({
    counts: [
      [1, 1],
      [1, 1],
    ],
    afterFirst: rows,
    same: rows,
  });
});

test("a backup from before time off was entered imports without the user's, and keeps the integration's", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // What an earlier release exported: the same file without the time off key.
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const { timeOff: _timeOff, ...old } = JSON.parse(json);
      yield* setLocalTime("2026-11-20T09:00");
      yield* (yield* Commands).execute(
        {
          _tag: "ReplaceTimeOff",
          source: "everhour",
          from: "2026-11-01",
          to: "2026-11-30",
          entries: [
            {
              sourceId: "1",
              startDay: "2026-11-02",
              endDay: "2026-11-02",
              portion: "full",
              minutes: null,
              weekends: "skip",
              kind: "Vacation",
              note: null,
            },
          ],
        },
        { _tag: "Integration", integrationId: "everhour" },
      );
      yield* run([
        {
          _tag: "SaveTimeOff",
          id: "t2",
          startDay: "2026-11-13",
          endDay: "2026-11-13",
          portion: "full",
          minutes: null,
          kind: "Vacation",
        },
      ]);
      const admin = yield* Admin;
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      yield* admin.importSnapshot(yield* admin.parseSnapshot(JSON.stringify(old)), { dryRun: false });
      return yield* sql`SELECT source, source_id FROM time_off`;
    }),
  );
  expect(result).toEqual([{ source: "everhour", sourceId: "1" }]);
});

test("a backup that breaks a rule across rows is refused with the rule, and the data is kept", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* run([{ _tag: "CreateTask", id: "kept", title: "Kept" }]);
      const admin = yield* Admin;
      const snapshot = yield* admin.parseSnapshot(json);
      const entry = snapshot.timeEntries[0]!;
      // A second entry over the same time: every row is valid, together they overlap.
      const broken: Snapshot = { ...snapshot, timeEntries: [entry, { ...entry, id: "copy" }] };
      const error = yield* Effect.flip(admin.importSnapshot(broken, { dryRun: false }));
      return { error, titles: yield* sql`SELECT title FROM tasks` };
    }),
  );
  expect(result.error._tag).toEqual("SnapshotInvalid");
  expect(result.error.issues.some((issue) => issue.startsWith("interval entries overlap"))).toBe(true);
  expect(result.titles).toEqual([{ title: "Kept" }]);
});

test("a backup from before work schedules imports, and replaces the schedule with the default", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // What an earlier release exported: the same file without the key.
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const { workSchedules: _schedules, ...old } = JSON.parse(json);
      yield* setLocalTime("2026-11-03T12:00");
      yield* run([{ _tag: "SetWorkSchedule", schedule }]);
      const admin = yield* Admin;
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const imported = yield* admin.importSnapshot(yield* admin.parseSnapshot(JSON.stringify(old)), { dryRun: false });
      return {
        tasks: imported.insertedCounts.tasks,
        schedules: yield* sql`SELECT effective_from FROM work_schedules`,
      };
    }),
  );
  expect(result).toEqual({ tasks: 2, schedules: [] });
});

test("a backup from before the balance imports, and leaves no balance counting", async () => {
  const json = await exportedJson();
  const result = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // What an earlier release exported: the same file without the balance keys.
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const { balanceStart: _start, balanceCorrections: _corrections, balanceCheckedDays: _checked, ...old } = JSON.parse(json);
      yield* setLocalTime("2026-11-03T12:00");
      yield* run([
        { _tag: "SetBalanceStart", start: { firstDay: "2026-10-01", openingMinutes: 0, note: null } },
        { _tag: "SaveBalanceCorrection", correction: { id: "x", day: "2026-10-31", minutes: 60, note: "Before" } },
      ]);
      const admin = yield* Admin;
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      yield* admin.importSnapshot(yield* admin.parseSnapshot(JSON.stringify(old)), { dryRun: false });
      return {
        start: yield* sql`SELECT * FROM balance_start`,
        corrections: yield* sql`SELECT * FROM balance_corrections`,
      };
    }),
  );
  expect(result).toEqual({ start: [], corrections: [] });
});

test("tasks in a backup from before booked tasks import as listed", async () => {
  const json = await exportedJson();
  const presences = await runTest(
    Effect.gen(function* () {
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const backup = JSON.parse(json);
      backup.tasks = backup.tasks.map(({ presence: _presence, ...task }: Record<string, unknown>) => task);
      const admin = yield* Admin;
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      yield* admin.importSnapshot(yield* admin.parseSnapshot(JSON.stringify(backup)), { dryRun: false });
      return (yield* admin.exportSnapshot).tasks.map((task) => task.presence);
    }),
  );
  expect(presences).toEqual(["listed", "listed"]);
});

test("a schedule in a backup from before start and break times and the full-time week imports without them", async () => {
  const json = await exportedJson();
  const schedules = await runTest(
    Effect.gen(function* () {
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const backup = JSON.parse(json);
      const {
        startMinutes: _start,
        breakStartMinutes: _breakStart,
        fullTimeMinutes: _fullTime,
        ...untimed
      } = backup.workSchedules[0];
      const admin = yield* Admin;
      // @effect-diagnostics-next-line preferSchemaOverJson:off - the test edits the raw file
      const snapshot = yield* admin.parseSnapshot(JSON.stringify({ ...backup, workSchedules: [untimed] }));
      yield* admin.importSnapshot(snapshot, { dryRun: false });
      return (yield* admin.exportSnapshot).workSchedules;
    }),
  );
  expect(schedules).toEqual([{ ...schedule, fullTimeMinutes: null }]);
});

test("a file that is not a backup is refused with every problem listed", async () => {
  const issues = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      return [
        (yield* Effect.flip(admin.parseSnapshot("{ not json"))).issues,
        (yield* Effect.flip(admin.parseSnapshot('{"version":2}'))).issues.length > 0,
      ];
    }),
  );
  expect(issues).toEqual([["Expected a valid JSON string"], true]);
});

test("resetting deletes everything, the integrations' own tables too, and stops commands until reload", async () => {
  const result = await runTest(
    Effect.gen(function* () {
      yield* seed;
      // An Everhour account's state: left behind, a later connection would resume it.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO integration_connections (integration_id, settings) VALUES ('everhour', '{}')`;
      yield* sql`INSERT INTO everhour_account (id, user_id, user_name, team_name) VALUES (1, 7, 'Someone', 'Team')`;
      yield* sql`INSERT INTO everhour_bookings (task_id, day, booked_s, state) VALUES ('a', '2026-11-27', 600, 'synced')`;
      yield* sql`INSERT INTO everhour_days (day, seconds) VALUES ('2026-11-27', 600)`;
      yield* (yield* Commands).execute({
        _tag: "ReplaceTimeOff",
        source: "everhour",
        from: "2026-11-01",
        to: "2026-11-30",
        entries: [
          {
            sourceId: "1",
            startDay: "2026-11-27",
            endDay: "2026-11-27",
            portion: "full",
            minutes: null,
            weekends: "skip",
            kind: "Vacation",
            note: null,
          },
        ],
      });
      const admin = yield* Admin;
      yield* admin.resetAllData;
      const snapshot = yield* admin.exportSnapshot;
      const error = yield* Effect.flip((yield* Commands).execute({ _tag: "CreateTask", id: "x", title: "x" }));
      return {
        rows: [
          snapshot.tasks,
          snapshot.labels,
          snapshot.taskDays,
          snapshot.timeEntries,
          snapshot.taskTransitions,
          snapshot.workSchedules,
          yield* admin.listTable("time_off"),
          yield* admin.listTable("integration_connections"),
          yield* admin.listTable("everhour_account"),
          yield* admin.listTable("everhour_bookings"),
          yield* admin.listTable("everhour_days"),
        ],
        reason: error.reason._tag,
      };
    }),
  );
  expect(result).toEqual({ rows: [[], [], [], [], [], [], [], [], [], [], []], reason: "StorageReplaced" });
});
