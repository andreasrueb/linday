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
  expect(result.applied).toEqual([4, 5, 6]);
  expect(result.unchanged[1]).toEqual(result.unchanged[0]!);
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
    applied: [5, 6],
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
    applied: [6],
    rows: [
      { ...saved, fullTimeMinutes: null },
      { ...saved, effectiveFrom: "2027-01-04", fullTimeMinutes: 2520 },
    ],
  });
});
