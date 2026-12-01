import { describe, expect, test } from "bun:test";
import { Label, Task, TaskDay, TaskTransition, TimeEntry } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { runTest } from "./testing";

const MS = 1_793_000_000_000; // November 2026

const taskRow = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Task ${id}`,
  description: null,
  estimateMinutes: null,
  position: 1000,
  status: "ready",
  runningSinceMs: null,
  doneAtMs: null,
  doneDay: null,
  createdAtMs: MS,
  updatedAtMs: MS,
  ...overrides,
});

const dayRow = (overrides: Record<string, unknown> = {}) => ({
  taskId: "a",
  day: "2026-11-03",
  kind: "planned",
  position: 1000,
  plannedMinutes: null,
  createdAtMs: MS,
  ...overrides,
});

const entryRow = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  taskId: "a",
  day: "2026-11-03",
  startedAtMs: MS,
  endedAtMs: MS + 60_000,
  durationMs: 60_000,
  source: "timer",
  ...overrides,
});

const scheduleRow = (overrides: Record<string, unknown> = {}) => ({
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
  fullTimeMinutes: null,
  ...overrides,
});

type Insert = { readonly table: string; readonly row: Record<string, unknown> };

const insert = (table: string, row: Record<string, unknown>): Insert => ({ table, row });

/** Inserts `rows` in order; the outcome of the last one: "ok" or the SqlError reason. */
const attempt = (rows: ReadonlyArray<Insert>) =>
  runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const write = (i: Insert) => sql`INSERT INTO ${sql(i.table)} ${sql.insert(i.row)}`;
      for (const i of rows.slice(0, -1)) yield* write(i).pipe(Effect.orDie);
      const last = rows.at(-1);
      if (last === undefined) return "ok";
      return yield* write(last).pipe(
        Effect.as("ok"),
        Effect.catchTag("SqlError", (error) => Effect.succeed(error.reason._tag)),
      );
    }),
  );

const taskA = insert("tasks", taskRow("a"));

/**
 * Every case is a valid write and the same write with one rule broken, so a
 * rejection is known to come from that rule and not from a malformed row.
 * wa-sqlite reports unique violations as `ConstraintError` too.
 */
const cases: ReadonlyArray<{
  readonly rule: string;
  readonly valid: ReadonlyArray<Insert>;
  readonly invalid: ReadonlyArray<Insert>;
}> = [
  {
    rule: "only a started task can run",
    valid: [insert("tasks", taskRow("a", { status: "started", runningSinceMs: MS }))],
    invalid: [insert("tasks", taskRow("a", { runningSinceMs: MS }))],
  },
  {
    rule: "at most one task runs",
    valid: [
      insert("tasks", taskRow("a", { status: "started", runningSinceMs: MS })),
      insert("tasks", taskRow("b", { status: "started" })),
    ],
    invalid: [
      insert("tasks", taskRow("a", { status: "started", runningSinceMs: MS })),
      insert("tasks", taskRow("b", { status: "started", runningSinceMs: MS })),
    ],
  },
  {
    rule: "a done task has a completion time",
    valid: [insert("tasks", taskRow("a", { status: "done", doneAtMs: MS, doneDay: "2026-11-03" }))],
    invalid: [insert("tasks", taskRow("a", { status: "done" }))],
  },
  {
    rule: "a completion time and day come together",
    valid: [insert("tasks", taskRow("a", { status: "done", doneAtMs: MS, doneDay: "2026-11-03" }))],
    invalid: [insert("tasks", taskRow("a", { status: "done", doneAtMs: MS }))],
  },
  {
    rule: "an open task has no completion time",
    valid: [insert("tasks", taskRow("a", { status: "started" }))],
    invalid: [insert("tasks", taskRow("a", { status: "started", doneAtMs: MS, doneDay: "2026-11-03" }))],
  },
  {
    rule: "a title is not blank",
    valid: [insert("tasks", taskRow("a", { title: "x" }))],
    invalid: [insert("tasks", taskRow("a", { title: "   " }))],
  },
  {
    rule: "tables are strict about types",
    valid: [insert("tasks", taskRow("a", { position: 1500.5 }))],
    invalid: [insert("tasks", taskRow("a", { position: "first" }))],
  },
  {
    rule: "a day row belongs to an existing task",
    valid: [taskA, insert("task_days", dayRow())],
    invalid: [insert("task_days", dayRow())],
  },
  {
    rule: "a task is on a day at most once",
    valid: [taskA, insert("task_days", dayRow()), insert("task_days", dayRow({ day: "2026-11-04" }))],
    invalid: [taskA, insert("task_days", dayRow()), insert("task_days", dayRow({ kind: "worked" }))],
  },
  {
    rule: "only a planned or carried row has a budget",
    valid: [taskA, insert("task_days", dayRow({ kind: "carried", plannedMinutes: 30 }))],
    invalid: [taskA, insert("task_days", dayRow({ kind: "worked", plannedMinutes: 30 }))],
  },
  {
    rule: "an interval's duration is its length",
    valid: [taskA, insert("time_entries", entryRow("e1"))],
    invalid: [taskA, insert("time_entries", entryRow("e1", { durationMs: 59_999 }))],
  },
  {
    rule: "an interval ends after it starts",
    valid: [taskA, insert("time_entries", entryRow("e1"))],
    invalid: [taskA, insert("time_entries", entryRow("e1", { endedAtMs: MS - 60_000, durationMs: 60_000 }))],
  },
  {
    rule: "an interval has both ends or neither",
    valid: [taskA, insert("time_entries", entryRow("e1", { startedAtMs: null, endedAtMs: null, source: "integration" }))],
    invalid: [taskA, insert("time_entries", entryRow("e1", { endedAtMs: null, source: "integration" }))],
  },
  {
    rule: "only integrations store duration-only entries",
    valid: [taskA, insert("time_entries", entryRow("e1", { startedAtMs: null, endedAtMs: null, source: "integration" }))],
    invalid: [taskA, insert("time_entries", entryRow("e1", { startedAtMs: null, endedAtMs: null, source: "manual" }))],
  },
  {
    rule: "an entry has a positive duration",
    valid: [taskA, insert("time_entries", entryRow("e1", { startedAtMs: null, endedAtMs: null, source: "integration" }))],
    invalid: [
      taskA,
      insert("time_entries", entryRow("e1", { startedAtMs: null, endedAtMs: null, durationMs: 0, source: "integration" })),
    ],
  },
  {
    rule: "a transition changes the status",
    valid: [
      taskA,
      insert("task_transitions", { taskId: "a", fromStatus: "ready", toStatus: "started", atMs: MS, day: "2026-11-03" }),
    ],
    invalid: [
      taskA,
      insert("task_transitions", { taskId: "a", fromStatus: "started", toStatus: "started", atMs: MS, day: "2026-11-03" }),
    ],
  },
  {
    rule: "a day's hours fit in a day",
    valid: [insert("work_schedules", scheduleRow({ monMinutes: 1440 }))],
    invalid: [insert("work_schedules", scheduleRow({ monMinutes: 1441 }))],
  },
  {
    rule: "a usual start is a time of day",
    valid: [insert("work_schedules", scheduleRow({ startMinutes: 480, breakStartMinutes: 720 }))],
    invalid: [insert("work_schedules", scheduleRow({ startMinutes: 1500 }))],
  },
  {
    rule: "a full-time week has hours and fits in a week",
    valid: [insert("work_schedules", scheduleRow({ fullTimeMinutes: 10080 }))],
    invalid: [insert("work_schedules", scheduleRow({ fullTimeMinutes: 0 }))],
  },
  {
    rule: "one schedule version starts on a day",
    valid: [insert("work_schedules", scheduleRow()), insert("work_schedules", scheduleRow({ effectiveFrom: "2027-01-04" }))],
    invalid: [insert("work_schedules", scheduleRow()), insert("work_schedules", scheduleRow({ monMinutes: 432 }))],
  },
  {
    rule: "label names are unique by key",
    valid: [
      insert("labels", { id: "l1", name: "Work", nameKey: "work", color: "red" }),
      insert("labels", { id: "l2", name: "Home", nameKey: "home", color: "red" }),
    ],
    invalid: [
      insert("labels", { id: "l1", name: "Work", nameKey: "work", color: "red" }),
      insert("labels", { id: "l2", name: "WORK", nameKey: "work", color: "red" }),
    ],
  },
];

describe("schema constraints", () => {
  for (const c of cases) {
    test(c.rule, async () => {
      expect([await attempt(c.valid), await attempt(c.invalid)]).toEqual(["ok", "ConstraintError"]);
    });
  }
});

test("deleting a task deletes its day rows, entries, transitions and label links, but not the label", async () => {
  const left = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO tasks ${sql.insert(taskRow("a", { status: "started" }))}`;
      yield* sql`INSERT INTO tasks ${sql.insert(taskRow("b"))}`;
      yield* sql`INSERT INTO task_days ${sql.insert(dayRow())}`;
      yield* sql`INSERT INTO task_days ${sql.insert(dayRow({ taskId: "b" }))}`;
      yield* sql`INSERT INTO time_entries ${sql.insert(entryRow("e1"))}`;
      yield* sql`INSERT INTO task_transitions ${sql.insert({ taskId: "a", fromStatus: "ready", toStatus: "started", atMs: MS, day: "2026-11-03" })}`;
      yield* sql`INSERT INTO labels ${sql.insert({ id: "l1", name: "Work", nameKey: "work", color: "red" })}`;
      yield* sql`INSERT INTO task_labels ${sql.insert({ taskId: "a", labelId: "l1" })}`;
      yield* sql`DELETE FROM tasks WHERE id = 'a'`;
      const count = (table: string) =>
        sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql(table)}`.pipe(Effect.map(([row]) => row?.n));
      return {
        tasks: yield* count("tasks"),
        taskDays: yield* count("task_days"),
        timeEntries: yield* count("time_entries"),
        taskTransitions: yield* count("task_transitions"),
        taskLabels: yield* count("task_labels"),
        labels: yield* count("labels"),
      };
    }),
  );
  expect(left).toEqual({ tasks: 1, taskDays: 1, timeEntries: 0, taskTransitions: 0, taskLabels: 0, labels: 1 });
});

test("rows read back decode into the domain schemas, epoch milliseconds as numbers", async () => {
  const decoded = await runTest(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO tasks ${sql.insert(taskRow("a", { status: "done", doneAtMs: MS + 1, doneDay: "2026-11-03", estimateMinutes: 90 }))}`;
      yield* sql`INSERT INTO task_days ${sql.insert(dayRow({ plannedMinutes: 45, position: 1500.5 }))}`;
      yield* sql`INSERT INTO time_entries ${sql.insert(entryRow("e1"))}`;
      yield* sql`INSERT INTO task_transitions ${sql.insert({ taskId: "a", fromStatus: "ready", toStatus: "done", atMs: MS, day: "2026-11-03" })}`;
      yield* sql`INSERT INTO labels ${sql.insert({ id: "l1", name: "Ärger", nameKey: "ärger", color: "red" })}`;
      const [task] = yield* sql`SELECT * FROM tasks`;
      const [day] = yield* sql`SELECT * FROM task_days`;
      const [entry] = yield* sql`SELECT * FROM time_entries`;
      const [transition] = yield* sql`SELECT * FROM task_transitions`;
      const [label] = yield* sql`SELECT * FROM labels`;
      return {
        task: Schema.decodeUnknownSync(Task)(task),
        day: Schema.decodeUnknownSync(TaskDay)(day),
        entry: Schema.decodeUnknownSync(TimeEntry)(entry),
        transition: Schema.decodeUnknownSync(TaskTransition)(transition),
        label: Schema.decodeUnknownSync(Label)(label),
      };
    }),
  );
  expect(decoded).toEqual({
    task: {
      ...taskRow("a", { status: "done", doneAtMs: MS + 1, doneDay: "2026-11-03", estimateMinutes: 90 }),
      presence: "listed",
    } as Task,
    day: dayRow({ plannedMinutes: 45, position: 1500.5 }) as TaskDay,
    entry: entryRow("e1") as TimeEntry,
    transition: { seq: 1, taskId: "a", fromStatus: "ready", toStatus: "done", atMs: MS, day: "2026-11-03" },
    label: { id: "l1", name: "Ärger", nameKey: "ärger", color: "red" },
  });
});
