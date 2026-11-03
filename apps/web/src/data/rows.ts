import {
  CycleItemStatus,
  Label,
  TimeEntry,
  type CycleItem,
  type Task,
  type TaskStatus,
} from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

/*
 * Queries are built once per service with `SqlSchema`, which compiles their
 * schemas once. A failed query or a row that does not match its schema is a
 * bug rather than an expected error, so both die.
 */

interface QueryOptions<Req extends Schema.Constraint, Res extends Schema.Constraint, R> {
  readonly Request: Req;
  readonly Result: Res;
  readonly execute: (
    request: Req["Encoded"],
  ) => Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError, R>;
}

/** A query returning every matching row. */
export const findAll = <Req extends Schema.Constraint, Res extends Schema.Constraint, R>(
  options: QueryOptions<Req, Res, R>,
) => {
  const query = SqlSchema.findAll(options);
  return (request: Req["Type"]) => Effect.orDie(query(request));
};

/** A query returning the first matching row, if any. */
export const findOne = <Req extends Schema.Constraint, Res extends Schema.Constraint, R>(
  options: QueryOptions<Req, Res, R>,
) => {
  const query = SqlSchema.findOneOption(options);
  return (request: Req["Type"]) => Effect.orDie(query(request));
};

/** Run a statement whose result is not needed; failures die. */
export const run = <A, R>(
  statement: Effect.Effect<A, SqlError.SqlError, R>,
): Effect.Effect<void, never, R> => statement.pipe(Effect.asVoid, Effect.orDie);

export const Ids = Schema.Array(Schema.String);

export const TaskRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  estimateMinutes: Schema.NullOr(Schema.Number),
  position: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type TaskRow = typeof TaskRow.Type;

export const CycleItemRow = Schema.Struct({
  id: Schema.String,
  taskId: Schema.String,
  cycleId: Schema.String,
  status: CycleItemStatus,
  estimateMinutes: Schema.NullOr(Schema.Number),
  position: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CycleItemRow = typeof CycleItemRow.Type;

export const TimeEntryRow = TimeEntry;
export const LabelRow = Label;

const TaskLabelRow = Schema.Struct({
  taskId: Schema.String,
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
});

const TaskItemStatusRow = Schema.Struct({ taskId: Schema.String, status: CycleItemStatus });

/**
 * A task's overall status follows from its cycle items, ordered by day: none
 * means backlog; the latest done means done; any in progress means in
 * progress; otherwise planned.
 */
export const deriveTaskStatus = (items: ReadonlyArray<{ status: CycleItemStatus }>): TaskStatus => {
  const latest = items.at(-1);
  if (latest === undefined) return "backlog";
  if (latest.status === "done") return "done";
  if (items.some((item) => item.status === "in_progress")) return "in_progress";
  return "planned";
};

function groupBy<A>(rows: ReadonlyArray<A>, key: (row: A) => string): Map<string, A[]> {
  const groups = new Map<string, A[]>();
  for (const row of rows) {
    const list = groups.get(key(row));
    if (list) list.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Turns task and cycle item rows into the full domain values. */
export const makeHydrate = (sql: SqlClient.SqlClient) => {
  const labelsOf = findAll({
    Request: Ids,
    Result: TaskLabelRow,
    execute: (taskIds) => sql`
      SELECT tl.task_id, l.id, l.name, l.color
      FROM task_labels tl JOIN labels l ON l.id = tl.label_id
      WHERE tl.task_id IN ${sql.in(taskIds)}
      ORDER BY l.name`,
  });
  const statusesOf = findAll({
    Request: Ids,
    Result: TaskItemStatusRow,
    execute: (taskIds) => sql`
      SELECT task_id, status FROM cycle_items
      WHERE task_id IN ${sql.in(taskIds)}
      ORDER BY cycle_id`,
  });
  const tasksById = findAll({
    Request: Ids,
    Result: TaskRow,
    execute: (ids) => sql`SELECT * FROM tasks WHERE id IN ${sql.in(ids)}`,
  });
  const entriesOf = findAll({
    Request: Ids,
    Result: TimeEntryRow,
    execute: (cycleItemIds) => sql`
      SELECT * FROM time_entries
      WHERE cycle_item_id IN ${sql.in(cycleItemIds)}
      ORDER BY started_at`,
  });

  /** Add labels and derived status to task rows, keeping their order. */
  const tasks = Effect.fn("hydrateTasks")(function* (rows: ReadonlyArray<TaskRow>) {
    if (rows.length === 0) return [] as Task[];
    const ids = rows.map((row) => row.id);
    const labelsByTask = groupBy(yield* labelsOf(ids), (row) => row.taskId);
    const statusesByTask = groupBy(yield* statusesOf(ids), (row) => row.taskId);
    return rows.map(
      (row): Task => ({
        ...row,
        status: deriveTaskStatus(statusesByTask.get(row.id) ?? []),
        labels: (labelsByTask.get(row.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
      }),
    );
  });

  /** Add the task and time entries to cycle item rows, keeping their order. */
  const cycleItems = Effect.fn("hydrateCycleItems")(function* (rows: ReadonlyArray<CycleItemRow>) {
    if (rows.length === 0) return [] as CycleItem[];
    const taskRows = yield* tasksById([...new Set(rows.map((row) => row.taskId))]);
    const taskMap = new Map((yield* tasks(taskRows)).map((task) => [task.id, task]));
    const entriesByItem = groupBy(
      yield* entriesOf(rows.map((row) => row.id)),
      (entry) => entry.cycleItemId,
    );
    return rows.flatMap((row): CycleItem[] => {
      const task = taskMap.get(row.taskId);
      return task ? [{ ...row, task, timeEntries: entriesByItem.get(row.id) ?? [] }] : [];
    });
  });

  return { tasks, cycleItems };
};
