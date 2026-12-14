import { expect, test } from "bun:test";
import { SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { migrations } from "./migrations";
import m0001 from "./migrations/0001_schema";
import m0002 from "./migrations/0002_integrations";
import m0003 from "./migrations/0003_everhour";
import m0004 from "./migrations/0004_work_schedule";
import m0005 from "./migrations/0005_schedule_times";
import m0006 from "./migrations/0006_schedule_full_time";
import m0007 from "./migrations/0007_time_off";
import m0008 from "./migrations/0008_balance";
import m0009 from "./migrations/0009_everhour_retry";
import { runUnmigrated } from "./testing";

const MS = 1_793_000_000_000; // November 2026

test("the schedule table is added to data written before it, and that data is left alone", async () => {
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({ "0001_schema": m0001, "0002_integrations": m0002, "0003_everhour": m0003 }),
      });
      // A task running over midnight with tracked time, as a user of the previous release has it.
      yield* sql`INSERT INTO tasks ${sql.insert({
        id: "a",
        title: "Write",
        position: 1000,
        status: "started",
        runningSinceMs: MS + 120_000,
        createdAtMs: MS,
        updatedAtMs: MS,
      })}`;
      yield* sql`INSERT INTO task_days ${sql.insert({ taskId: "a", day: "2026-11-03", kind: "worked", position: 1000, createdAtMs: MS })}`;
      yield* sql`INSERT INTO time_entries ${sql.insert({
        id: "e1",
        taskId: "a",
        day: "2026-11-03",
        startedAtMs: MS,
        endedAtMs: MS + 60_000,
        durationMs: 60_000,
        source: "timer",
      })}`;
      const before = {
        tasks: yield* sql`SELECT * FROM tasks`,
        days: yield* sql`SELECT * FROM task_days`,
        entries: yield* sql`SELECT * FROM time_entries`,
      };
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      const after = {
        tasks: yield* sql`SELECT * FROM tasks`,
        days: yield* sql`SELECT * FROM task_days`,
        entries: yield* sql`SELECT * FROM time_entries`,
      };
      return {
        applied: applied.map(([id]) => id),
        unchanged: [before, after],
        schedules: yield* sql`SELECT * FROM work_schedules`,
      };
    }),
  );
  expect(result.applied).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  // Left alone: the only difference is the presence every task gets, listed.
  const [before, after] = result.unchanged as [(typeof result.unchanged)[0], (typeof result.unchanged)[0]];
  expect(after).toEqual({ ...before, tasks: before.tasks.map((task) => ({ ...task, presence: "listed" })) });
  expect(result.unchanged[1]!.entries).toHaveLength(1);
  expect(result.schedules).toEqual([]);
});

test("0005 gives a schedule saved before it no start and break time, and keeps its hours", async () => {
  const saved = {
    effectiveFrom: "1970-01-01",
    monMinutes: 504,
    tueMinutes: 504,
    wedMinutes: 504,
    thuMinutes: 504,
    friMinutes: 504,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes: 45,
  };
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
        }),
      });
      yield* sql`INSERT INTO work_schedules ${sql.insert(saved)}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      yield* sql`INSERT INTO work_schedules ${sql.insert({ ...saved, effectiveFrom: "2027-01-04", startMinutes: 480, breakStartMinutes: 720 })}`;
      return {
        applied: applied.map(([id]) => id),
        rows: yield* sql`SELECT * FROM work_schedules ORDER BY effective_from`,
      };
    }),
  );
  expect(result).toEqual({
    applied: [5, 6, 7, 8, 9, 10, 11, 12, 13],
    rows: [
      { ...saved, startMinutes: null, breakStartMinutes: null, fullTimeMinutes: null },
      { ...saved, effectiveFrom: "2027-01-04", startMinutes: 480, breakStartMinutes: 720, fullTimeMinutes: null },
    ],
  });
});

test("0006 gives a schedule saved before it no full-time week, and keeps its hours and times", async () => {
  const saved = {
    effectiveFrom: "1970-01-01",
    monMinutes: 504,
    tueMinutes: 504,
    wedMinutes: 504,
    thuMinutes: 504,
    friMinutes: 504,
    satMinutes: 0,
    sunMinutes: 0,
    breakMinutes: 45,
    startMinutes: 480,
    breakStartMinutes: 720,
  };
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
          "0005_schedule_times": m0005,
        }),
      });
      yield* sql`INSERT INTO work_schedules ${sql.insert(saved)}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      yield* sql`INSERT INTO work_schedules ${sql.insert({ ...saved, effectiveFrom: "2027-01-04", fullTimeMinutes: 2520 })}`;
      return {
        applied: applied.map(([id]) => id),
        rows: yield* sql`SELECT * FROM work_schedules ORDER BY effective_from`,
      };
    }),
  );
  expect(result).toEqual({
    applied: [6, 7, 8, 9, 10, 11, 12, 13],
    rows: [
      { ...saved, fullTimeMinutes: null },
      { ...saved, effectiveFrom: "2027-01-04", fullTimeMinutes: 2520 },
    ],
  });
});

test("0007 adds time off to data written before it, keeps the schedule, and refuses hours without minutes", async () => {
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
    startMinutes: 480,
    breakStartMinutes: 720,
    fullTimeMinutes: 2520,
  };
  const halfDay = {
    source: "everhour",
    sourceId: "101",
    startDay: "2026-11-27",
    endDay: "2026-11-27",
    portion: "half",
    minutes: null,
    weekends: "skip",
    kind: "Vacation",
    note: null,
  };
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
          "0005_schedule_times": m0005,
          "0006_schedule_full_time": m0006,
        }),
      });
      yield* sql`INSERT INTO work_schedules ${sql.insert(schedule)}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      const empty = yield* sql`SELECT * FROM time_off`;
      yield* sql`INSERT INTO time_off ${sql.insert(halfDay)}`;
      const refuse = (row: Record<string, unknown>) =>
        sql`INSERT INTO time_off ${sql.insert(row)}`.pipe(
          Effect.as("accepted"),
          Effect.catchTag("SqlError", () => Effect.succeed("refused")),
        );
      return {
        applied: applied.map(([id]) => id),
        schedules: yield* sql`SELECT * FROM work_schedules`,
        empty,
        refused: [
          yield* refuse({ ...halfDay, sourceId: "a", portion: "hours" }),
          yield* refuse({ ...halfDay, sourceId: "b", minutes: 120 }),
          yield* refuse({ ...halfDay, sourceId: "c", endDay: "2026-11-26" }),
          // The same id of the same source a second time.
          yield* refuse(halfDay),
          yield* refuse({ ...halfDay, source: "calendar" }),
        ],
        rows: yield* sql`SELECT * FROM time_off ORDER BY source`,
      };
    }),
  );
  expect(result).toEqual({
    applied: [7, 8, 9, 10, 11, 12, 13],
    schedules: [schedule],
    empty: [],
    refused: ["refused", "refused", "refused", "refused", "accepted"],
    rows: [{ ...halfDay, source: "calendar" }, halfDay],
  });
});

test("0008 fills Everhour's day totals from the records pulled before it, 0 on a pulled day without any, and starts no balance", async () => {
  const record = (everhourTaskId: string, day: string, seconds: number) => ({
    everhourTaskId,
    everhourTaskName: `Task ${everhourTaskId}`,
    day,
    seconds,
  });
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
          "0005_schedule_times": m0005,
          "0006_schedule_full_time": m0006,
          "0007_time_off": m0007,
        }),
      });
      // Two tasks on the 2nd, nothing on the 3rd (it was pulled, with no time), one on the 4th.
      yield* sql`INSERT INTO everhour_records ${sql.insert([
        record("t1", "2026-11-02", 3600),
        record("t2", "2026-11-02", 1800),
        record("t1", "2026-11-04", 600),
      ])}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      const refuse = (statement: Effect.Effect<unknown, unknown>) =>
        statement.pipe(
          Effect.as("accepted"),
          Effect.catch(() => Effect.succeed("refused")),
        );
      return {
        applied: applied.map(([id]) => id),
        days: yield* sql`SELECT * FROM everhour_days ORDER BY day`,
        start: yield* sql`SELECT * FROM balance_start`,
        refused: [
          yield* refuse(sql`INSERT INTO balance_start (id, first_day, opening_minutes) VALUES (2, '2026-11-01', 0)`),
          yield* refuse(sql`INSERT INTO balance_corrections (id, day, minutes, note) VALUES ('c', '2026-11-01', 0, 'None')`),
          yield* refuse(sql`INSERT INTO balance_start (id, first_day, opening_minutes) VALUES (1, '2026-11-01', 0)`),
        ],
      };
    }),
  );
  expect(result).toEqual({
    applied: [8, 9, 10, 11, 12, 13],
    days: [
      { day: "2026-11-02", seconds: 5400 },
      { day: "2026-11-03", seconds: 0 },
      { day: "2026-11-04", seconds: 600 },
    ],
    start: [],
    refused: ["refused", "refused", "accepted"],
  });
});

test("0008 on data never connected to Everhour fills no day totals", async () => {
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({ loader: migrations });
      return yield* sql`SELECT * FROM everhour_days`;
    }),
  );
  expect(result).toEqual([]);
});

test("0009 sends the days Everhour refused before it again at the next sync, and leaves the others", async () => {
  const booking = (taskId: string, state: string, note: string | null) => ({
    taskId,
    day: "2026-10-30",
    bookedS: 600,
    state,
    note,
    version: 2,
  });
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
          "0005_schedule_times": m0005,
          "0006_schedule_full_time": m0006,
          "0007_time_off": m0007,
          "0008_balance": m0008,
        }),
      });
      yield* sql`INSERT INTO everhour_bookings ${sql.insert([
        booking("refused", "refused", "Everhour refused the change: Bad Request"),
        booking("dirty", "dirty", null),
        booking("synced", "synced", null),
      ])}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      return {
        applied: applied.map(([id]) => id),
        bookings: yield* sql`SELECT task_id, booked_s, state, note, version, refusals, retry_at_ms
                             FROM everhour_bookings ORDER BY task_id`,
      };
    }),
  );
  expect(result).toEqual({
    applied: [9, 10, 11, 12, 13],
    bookings: [
      { taskId: "dirty", bookedS: 600, state: "dirty", note: null, version: 2, refusals: 0, retryAtMs: null },
      {
        taskId: "refused",
        bookedS: 600,
        state: "refused",
        note: "Everhour refused the change: Bad Request",
        version: 2,
        refusals: 1,
        retryAtMs: 0,
      },
      { taskId: "synced", bookedS: 600, state: "synced", note: null, version: 2, refusals: 0, retryAtMs: null },
    ],
  });
});

test("0010 lists every task, except the ones Everhour made for its timers, which become booked", async () => {
  const task = (id: string) => ({ id, title: `Task ${id}`, position: 1000, status: "started", createdAtMs: MS, updatedAtMs: MS });
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_schema": m0001,
          "0002_integrations": m0002,
          "0003_everhour": m0003,
          "0004_work_schedule": m0004,
          "0005_schedule_times": m0005,
          "0006_schedule_full_time": m0006,
          "0007_time_off": m0007,
          "0008_balance": m0008,
          "0009_everhour_retry": m0009,
        }),
      });
      // A task of the user's, one Everhour made for its timer, and one the user booked to an Everhour task.
      yield* sql`INSERT INTO tasks ${sql.insert([task("mine"), task("everhour:ev:ops7"), task("picked")])}`;
      yield* sql`INSERT INTO everhour_task_links ${sql.insert([
        { taskId: "everhour:ev:ops7", everhourTaskId: "ev:ops7", everhourTaskName: "Standup [OPS-7]", matchedBy: "picked" },
        { taskId: "picked", everhourTaskId: "ev:241", everhourTaskName: "Dark mode toggle [WEB-241]", matchedBy: "picked" },
      ])}`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      const refused = yield* sql`UPDATE tasks SET presence = 'hidden' WHERE id = 'mine'`.pipe(
        Effect.as("accepted"),
        Effect.catchTag("SqlError", () => Effect.succeed("refused")),
      );
      return {
        applied: applied.map(([id]) => id),
        tasks: yield* sql`SELECT id, presence FROM tasks ORDER BY id`,
        refused,
      };
    }),
  );
  expect(result).toEqual({
    applied: [10, 11, 12, 13],
    tasks: [
      { id: "everhour:ev:ops7", presence: "booked" },
      { id: "mine", presence: "listed" },
      { id: "picked", presence: "listed" },
    ],
    refused: "refused",
  });
});

test("an Everhour connection saved without the user's or team's name still upgrades, and its account is known", async () => {
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({ loader: Effect.map(migrations, (all) => all.filter(([id]) => id <= 10)) });
      yield* sql`INSERT INTO integration_connections (integration_id, settings) VALUES ('everhour', '{"userId":7}')`;
      const applied = yield* SqliteMigrator.run({ loader: migrations });
      return {
        applied: applied.map(([id]) => id),
        account: yield* sql`SELECT user_id, user_name, team_name FROM everhour_account`,
      };
    }),
  );
  expect(result).toEqual({ applied: [11, 12, 13], account: [{ userId: 7, userName: "", teamName: "" }] });
});

test("0013 leaves existing connections intact with no pending restore", async () => {
  const result = await runUnmigrated(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* SqliteMigrator.run({ loader: Effect.map(migrations, (all) => all.filter(([id]) => id <= 12)) });
      yield* sql`INSERT INTO integration_connections (integration_id, settings) VALUES ('linear', '{}')`;
      yield* SqliteMigrator.run({ loader: migrations });
      return [yield* sql`SELECT integration_id FROM integration_connections`, yield* sql`SELECT * FROM pending_linear_restore`];
    }),
  );
  expect(result).toEqual([[{ integrationId: "linear" }], []]);
});
