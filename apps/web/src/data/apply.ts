import type { Change } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TableName } from "./schema";

/** Writes one change; every change is one statement, `SetTaskLabels` one per label. */
export const makeApply = (sql: SqlClient.SqlClient) =>
  Effect.fnUntraced(function* (change: Change) {
    switch (change._tag) {
      case "InsertTask":
        return yield* sql`INSERT INTO tasks ${sql.insert(change.task)}`;
      case "UpdateTaskContent":
        return yield* sql`UPDATE tasks SET ${sql.update({ ...change.after, updatedAtMs: change.updatedAtMs })}
                          WHERE id = ${change.taskId}`;
      case "SetTaskPosition":
        return yield* sql`UPDATE tasks SET position = ${change.position} WHERE id = ${change.taskId}`;
      case "SetTaskPresence":
        return yield* sql`UPDATE tasks SET presence = ${change.to} WHERE id = ${change.taskId}`;
      case "DeleteTask":
        return yield* sql`DELETE FROM tasks WHERE id = ${change.task.id}`;
      case "SetStatus":
        return yield* sql`UPDATE tasks SET ${sql.update({ status: change.to, doneAtMs: change.doneAtMs, doneDay: change.doneDay })}
                          WHERE id = ${change.taskId}`;
      case "AppendTransition":
        return yield* sql`INSERT INTO task_transitions ${sql.insert({
          taskId: change.taskId,
          fromStatus: change.from,
          toStatus: change.to,
          atMs: change.atMs,
          day: change.day,
        })}`;
      case "StartTimer":
        return yield* sql`UPDATE tasks SET running_since_ms = ${change.atMs} WHERE id = ${change.taskId}`;
      case "StopTimer":
        return yield* sql`UPDATE tasks SET running_since_ms = NULL WHERE id = ${change.taskId}`;
      case "CorrectTimerStart":
        return yield* sql`UPDATE tasks SET running_since_ms = ${change.to} WHERE id = ${change.taskId}`;
      case "InsertEntry":
        return yield* sql`INSERT INTO time_entries ${sql.insert(change.entry)}`;
      case "UpdateEntry": {
        const { id, ...fields } = change.after;
        return yield* sql`UPDATE time_entries SET ${sql.update(fields)} WHERE id = ${id}`;
      }
      case "DeleteEntry":
        return yield* sql`DELETE FROM time_entries WHERE id = ${change.entry.id}`;
      case "InsertDay":
        return yield* sql`INSERT INTO task_days ${sql.insert(change.row)}`;
      case "UpdateDay": {
        const { kind, position, plannedMinutes } = change.after;
        return yield* sql`UPDATE task_days SET ${sql.update({ kind, position, plannedMinutes })}
                          WHERE task_id = ${change.before.taskId} AND day = ${change.before.day}`;
      }
      case "DeleteDay":
        return yield* sql`DELETE FROM task_days WHERE task_id = ${change.row.taskId} AND day = ${change.row.day}`;
      case "InsertLabel":
        return yield* sql`INSERT INTO labels ${sql.insert(change.label)}`;
      case "SetTaskLabels": {
        const removed = change.before.filter((id) => !change.after.includes(id));
        const added = change.after.filter((id) => !change.before.includes(id));
        if (removed.length > 0) {
          yield* sql`DELETE FROM task_labels WHERE task_id = ${change.taskId} AND label_id IN ${sql.in(removed)}`;
        }
        for (const labelId of added) {
          yield* sql`INSERT INTO task_labels ${sql.insert({ taskId: change.taskId, labelId })}`;
        }
        return;
      }
      case "PutWorkSchedule": {
        const { effectiveFrom, ...fields } = change.after;
        return yield* sql`INSERT INTO work_schedules ${sql.insert(change.after)}
                          ON CONFLICT (effective_from) DO UPDATE SET ${sql.update(fields)}`;
      }
      case "DeleteWorkSchedule":
        return yield* sql`DELETE FROM work_schedules WHERE effective_from = ${change.schedule.effectiveFrom}`;
      case "PutTimeOff": {
        const { source, sourceId, ...fields } = change.after;
        return yield* sql`INSERT INTO time_off ${sql.insert(change.after)}
                          ON CONFLICT (source, source_id) DO UPDATE SET ${sql.update(fields)}`;
      }
      case "DeleteTimeOff":
        return yield* sql`DELETE FROM time_off
                          WHERE source = ${change.timeOff.source} AND source_id = ${change.timeOff.sourceId}`;
      case "PutBalanceStart":
        return yield* sql`INSERT INTO balance_start ${sql.insert({ id: 1, ...change.after })}
                          ON CONFLICT (id) DO UPDATE SET ${sql.update(change.after)}`;
      case "DeleteBalanceStart":
        return yield* sql`DELETE FROM balance_start`;
      case "PutBalanceCorrection": {
        const { id, ...fields } = change.after;
        return yield* sql`INSERT INTO balance_corrections ${sql.insert(change.after)}
                          ON CONFLICT (id) DO UPDATE SET ${sql.update(fields)}`;
      }
      case "DeleteBalanceCorrection":
        return yield* sql`DELETE FROM balance_corrections WHERE id = ${change.correction.id}`;
      case "InsertCheckedDay":
        return yield* sql`INSERT INTO balance_checked_days (day) VALUES (${change.day})`;
      case "DeleteCheckedDay":
        return yield* sql`DELETE FROM balance_checked_days WHERE day = ${change.day}`;
    }
  });

const tablesOf = (change: Change): ReadonlyArray<TableName> => {
  switch (change._tag) {
    case "InsertTask":
    case "UpdateTaskContent":
    case "SetTaskPosition":
    case "SetTaskPresence":
    case "SetStatus":
    case "StartTimer":
    case "StopTimer":
    case "CorrectTimerStart":
      return ["tasks"];
    case "DeleteTask":
      // The cascade removes the task's rows from every child table.
      return ["tasks", "task_days", "time_entries", "task_transitions", "task_labels"];
    case "AppendTransition":
      return ["task_transitions"];
    case "InsertEntry":
    case "UpdateEntry":
    case "DeleteEntry":
      return ["time_entries"];
    case "InsertDay":
    case "UpdateDay":
    case "DeleteDay":
      return ["task_days"];
    case "InsertLabel":
      return ["labels"];
    case "SetTaskLabels":
      return ["task_labels"];
    case "PutWorkSchedule":
    case "DeleteWorkSchedule":
      return ["work_schedules"];
    case "PutTimeOff":
    case "DeleteTimeOff":
      return ["time_off"];
    case "PutBalanceStart":
    case "DeleteBalanceStart":
      return ["balance_start"];
    case "PutBalanceCorrection":
    case "DeleteBalanceCorrection":
      return ["balance_corrections"];
    case "InsertCheckedDay":
    case "DeleteCheckedDay":
      return ["balance_checked_days"];
  }
};

/** The tables `changes` write, including cascade targets, each once. */
export const tablesTouched = (changes: ReadonlyArray<Change>): TableName[] => [
  ...new Set(changes.flatMap(tablesOf)),
];
