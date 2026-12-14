import {
  BalanceCorrection,
  BalanceStart,
  type Command,
  type Context,
  dayOf,
  Label,
  splitAtMidnights,
  Task,
  TaskDay,
  type TaskSnapshot,
  TimeEntry,
  TimeOff,
  WorkSchedule,
} from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { findAll, findOne } from "./rows";

const Ids = Schema.Array(Schema.String);
const IdRow = Schema.Struct({ id: Schema.String });
const TaskDayRef = Schema.Struct({ taskId: Schema.String, day: Schema.String });
const TaskLabelRow = Schema.Struct({ taskId: Schema.String, labelId: Schema.String });
const PositionRow = Schema.Struct({ id: Schema.String, position: Schema.Finite });
const LatestRow = Schema.Struct({ latest: Schema.NullOr(Schema.Int) });
const Range = Schema.Struct({ startMs: Schema.Int, endMs: Schema.Int });

/** Everything in `Context` except ownership, which the integration hooks supply. */
type LoadedContext = Omit<Context, "ownership">;

const group = <A>(rows: ReadonlyArray<A>, key: (row: A) => string) => {
  const groups = new Map<string, A[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
};

/**
 * Loads the rows `decide` needs for one command: the tasks it may touch (with
 * their days, entries, transition days and labels), the running task, the rows
 * of every day it may place a row on, and what its time checks compare with.
 */
export const makeContextLoader = (sql: SqlClient.SqlClient) => {
  const tasksById = findAll({
    Request: Ids,
    Result: Task,
    execute: (ids) => sql`SELECT * FROM tasks WHERE id IN ${sql.in(ids)}`,
  });
  const daysOfTasks = findAll({
    Request: Ids,
    Result: TaskDay,
    execute: (ids) => sql`SELECT * FROM task_days WHERE task_id IN ${sql.in(ids)}`,
  });
  const entriesOfTasks = findAll({
    Request: Ids,
    Result: TimeEntry,
    execute: (ids) => sql`SELECT * FROM time_entries WHERE task_id IN ${sql.in(ids)}`,
  });
  const transitionDaysOfTasks = findAll({
    Request: Ids,
    Result: TaskDayRef,
    execute: (ids) => sql`SELECT DISTINCT task_id, day FROM task_transitions WHERE task_id IN ${sql.in(ids)}`,
  });
  const labelsOfTasks = findAll({
    Request: Ids,
    Result: TaskLabelRow,
    execute: (ids) => sql`SELECT task_id, label_id FROM task_labels WHERE task_id IN ${sql.in(ids)}`,
  });
  const runningTask = findOne({
    Request: Schema.Void,
    Result: IdRow,
    execute: () => sql`SELECT id FROM tasks WHERE running_since_ms IS NOT NULL`,
  });
  const latestIntervalEnd = findOne({
    Request: Schema.Void,
    Result: LatestRow,
    execute: () => sql`SELECT MAX(ended_at_ms) AS latest FROM time_entries WHERE ended_at_ms IS NOT NULL`,
  });
  const rowsOfDays = findAll({
    Request: Ids,
    Result: TaskDay,
    execute: (days) => sql`SELECT * FROM task_days WHERE day IN ${sql.in(days)}`,
  });
  const entriesById = findAll({
    Request: Ids,
    Result: TimeEntry,
    execute: (ids) => sql`SELECT * FROM time_entries WHERE id IN ${sql.in(ids)}`,
  });
  const intervalsIntersecting = findAll({
    Request: Range,
    Result: TimeEntry,
    execute: ({ startMs, endMs }) => sql`SELECT * FROM time_entries WHERE ended_at_ms > ${startMs} AND started_at_ms < ${endMs}`,
  });
  const allSchedules = findAll({
    Request: Schema.Void,
    Result: WorkSchedule,
    execute: () => sql`SELECT * FROM work_schedules`,
  });
  const allTimeOff = findAll({
    Request: Schema.Void,
    Result: TimeOff,
    execute: () => sql`SELECT * FROM time_off`,
  });
  const balanceStart = findOne({
    Request: Schema.Void,
    Result: BalanceStart,
    execute: () => sql`SELECT first_day, opening_minutes, note FROM balance_start`,
  });
  const allCorrections = findAll({
    Request: Schema.Void,
    Result: BalanceCorrection,
    execute: () => sql`SELECT * FROM balance_corrections`,
  });
  const checkedDay = findAll({
    Request: Schema.String,
    Result: Schema.Struct({ day: Schema.String }),
    execute: (day) => sql`SELECT day FROM balance_checked_days WHERE day = ${day}`,
  });
  const allLabels = findAll({ Request: Schema.Void, Result: Label, execute: () => sql`SELECT * FROM labels` });
  const allPositions = findAll({
    Request: Schema.Void,
    Result: PositionRow,
    execute: () => sql`SELECT id, position FROM tasks`,
  });
  // Unfinished tasks with an earlier day row and none today: what a day change may carry.
  const carryCandidates = findAll({
    Request: Schema.String,
    Result: IdRow,
    execute: (today) => sql`
      SELECT t.id FROM tasks t
      WHERE t.status != 'done'
        AND EXISTS (SELECT 1 FROM task_days d WHERE d.task_id = t.id AND d.day < ${today})
        AND NOT EXISTS (SELECT 1 FROM task_days d WHERE d.task_id = t.id AND d.day = ${today})`,
  });

  const snapshots = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    if (ids.length === 0) return new Map<string, TaskSnapshot>();
    const tasks = yield* tasksById(ids);
    const days = group(yield* daysOfTasks(ids), (row) => row.taskId);
    const entries = group(yield* entriesOfTasks(ids), (row) => row.taskId);
    const transitionDays = group(yield* transitionDaysOfTasks(ids), (row) => row.taskId);
    const labels = group(yield* labelsOfTasks(ids), (row) => row.taskId);
    return new Map(
      tasks.map((task): [string, TaskSnapshot] => [
        task.id,
        {
          task,
          days: days.get(task.id) ?? [],
          entries: entries.get(task.id) ?? [],
          transitionDays: (transitionDays.get(task.id) ?? []).map((row) => row.day),
          labelIds: (labels.get(task.id) ?? []).map((row) => row.labelId),
        },
      ]),
    );
  });

  return Effect.fnUntraced(function* (command: Command, nowMs: number, zone: DateTime.TimeZone): Effect.fn.Return<LoadedContext> {
    const today = dayOf(nowMs, zone);
    const taskIds = new Set<string>();
    const days = new Set<string>([today]);
    const entryIds: string[] = [];
    let overlapRange: { startMs: number; endMs: number } | undefined;
    let needsLabels = false;
    let needsPositions = false;
    let needsSchedules = false;
    let needsTimeOff = false;
    let needsBalanceStart = false;
    let needsCorrections = false;
    let checkedDays: ReadonlyArray<string> = [];

    const running = Option.getOrUndefined(yield* runningTask());
    if (running !== undefined) taskIds.add(running.id);

    switch (command._tag) {
      case "CreateTask":
        taskIds.add(command.id);
        needsPositions = true;
        break;
      case "ReorderTask":
        taskIds.add(command.taskId);
        needsPositions = true;
        break;
      case "SetLabels":
      case "AddLabelByName":
        taskIds.add(command.taskId);
        needsLabels = true;
        break;
      case "CreateLabel":
        needsLabels = true;
        break;
      case "Plan":
      case "Unplan":
      case "Reorder":
      case "ClearWorkedDay":
        taskIds.add(command.taskId);
        days.add(command.day);
        break;
      case "Reschedule":
        taskIds.add(command.taskId);
        days.add(command.from).add(command.to);
        break;
      case "AddTimeEntry": {
        taskIds.add(command.taskId);
        entryIds.push(command.id);
        const time = command.time;
        if (time._tag === "Duration") {
          days.add(time.day);
        } else {
          for (const segment of splitAtMidnights(time.startedAtMs, time.endedAtMs, zone)) days.add(segment.day);
          overlapRange = { startMs: time.startedAtMs, endMs: time.endedAtMs };
        }
        break;
      }
      case "EditTimeEntry":
      case "DeleteTimeEntry":
        entryIds.push(command.entryId);
        break;
      case "ShiftBoundary":
      case "InsertBreak":
        entryIds.push(command.previousEntryId);
        if (command.next._tag === "Entry") entryIds.push(command.next.entryId);
        else taskIds.add(command.next.taskId);
        break;
      case "SplitEntryWithBreak":
        if (command.target._tag === "Entry") entryIds.push(command.target.entryId);
        else taskIds.add(command.target.taskId);
        break;
      case "DayChange":
        for (const row of yield* carryCandidates(today)) taskIds.add(row.id);
        break;
      case "SetWorkSchedule":
      case "DeleteWorkSchedule":
        needsSchedules = true;
        break;
      case "ReplaceTimeOff":
      case "SaveTimeOff":
      case "DeleteTimeOff":
        needsTimeOff = true;
        break;
      case "SetBalanceStart":
        needsBalanceStart = true;
        break;
      case "SaveBalanceCorrection":
      case "DeleteBalanceCorrection":
        needsCorrections = true;
        break;
      case "SetDayChecked":
        checkedDays = (yield* checkedDay(command.day)).map((row) => row.day);
        break;
      default:
        taskIds.add(command.taskId);
    }

    const named = entryIds.length === 0 ? [] : yield* entriesById(entryIds);
    for (const entry of named) days.add(entry.day);
    if (command._tag === "EditTimeEntry" && command.time._tag === "Interval") {
      days.add(dayOf(command.time.startedAtMs, zone));
      overlapRange = { startMs: command.time.startedAtMs, endMs: command.time.endedAtMs };
    } else if (command._tag === "ShiftBoundary" || command._tag === "InsertBreak") {
      const prev = named.find((e) => e.id === command.previousEntryId);
      const nextEntryId = command.next._tag === "Entry" ? command.next.entryId : null;
      const nextEntry = nextEntryId === null ? undefined : named.find((e) => e.id === nextEntryId);
      if (command._tag === "ShiftBoundary") days.add(dayOf(command.atMs, zone));
      else days.add(dayOf(command.endMs, zone));
      if (prev !== undefined && prev.startedAtMs !== null) {
        const endMs =
          command.next._tag === "Running"
            ? nowMs
            : nextEntry !== undefined && nextEntry.endedAtMs !== null
              ? nextEntry.endedAtMs
              : (prev.endedAtMs ?? nowMs);
        if (prev.startedAtMs < endMs) overlapRange = { startMs: prev.startedAtMs, endMs };
      }
    }

    const tasks = yield* snapshots([...taskIds]);
    const runningSince = running === undefined ? null : (tasks.get(running.id)?.task.runningSinceMs ?? null);
    if (runningSince !== null) {
      for (const segment of splitAtMidnights(runningSince, Math.max(runningSince + 1, nowMs), zone)) {
        days.add(segment.day);
      }
    }

    return {
      tasks,
      runningTaskId: running?.id ?? null,
      dayRows: group(yield* rowsOfDays([...days]), (row) => row.day),
      taskPositions: needsPositions ? yield* allPositions() : [],
      entries: new Map(named.map((entry) => [entry.id, entry])),
      overlapping: overlapRange === undefined ? [] : yield* intervalsIntersecting(overlapRange),
      latestIntervalEndMs: Option.match(yield* latestIntervalEnd(), {
        onNone: () => null,
        onSome: (row) => row.latest,
      }),
      labels: needsLabels ? yield* allLabels() : [],
      workSchedules: needsSchedules ? yield* allSchedules() : [],
      timeOff: needsTimeOff ? yield* allTimeOff() : [],
      balanceStart: needsBalanceStart ? Option.getOrNull(yield* balanceStart()) : null,
      balanceCorrections: needsCorrections ? yield* allCorrections() : [],
      checkedDays,
    };
  });
};
