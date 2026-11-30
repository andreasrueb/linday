import {
  type Change,
  type Command,
  type Context,
  decide,
  emptyContext,
  isInterval,
  type Task,
  type TaskDay,
  type TaskSnapshot,
  type TimeEntry,
  userOrigin,
} from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import type { BoardItem } from "@/data/Reads";

/*
 * A day's board as it will look once `commands` are saved, worked out with
 * the same `decide` the executor runs. The board holds only its own tasks and
 * that day's rows and entries, so a rule needing more (another day's row, a
 * running task that is not on this board) may be judged on less; the database
 * result replaces the projection as soon as it is saved.
 */

const toTask = ({ task }: BoardItem): Task => ({
  id: task.id,
  title: task.title,
  description: task.description,
  estimateMinutes: task.estimateMinutes,
  position: task.position,
  status: task.status,
  runningSinceMs: task.runningSinceMs,
  // Not on the board; only whether it is set matters to `decide`.
  doneAtMs: task.status === "done" ? task.createdAtMs : null,
  doneDay: task.doneDay,
  createdAtMs: task.createdAtMs,
  presence: task.presence,
  updatedAtMs: task.createdAtMs,
});

const toRow = (item: BoardItem): TaskDay => ({
  taskId: item.task.id,
  day: item.day,
  kind: item.kind,
  position: item.position,
  plannedMinutes: item.plannedMinutes,
  createdAtMs: 0,
});

/** What `decide` can know from the board alone. */
const boardContext = (items: ReadonlyArray<BoardItem>, day: string): Context => {
  const entries = items.flatMap((item) => item.entries);
  const ends = entries.filter(isInterval).map((entry) => entry.endedAtMs);
  const running = items.find((item) => item.task.runningSinceMs !== null);
  return {
    ...emptyContext,
    tasks: new Map(
      items.map((item): [string, TaskSnapshot] => [
        item.task.id,
        {
          task: toTask(item),
          days: [toRow(item)],
          entries: item.entries,
          transitionDays: [],
          labelIds: item.task.labels.map((label) => label.id),
        },
      ]),
    ),
    runningTaskId: running?.task.id ?? null,
    dayRows: new Map([[day, items.map(toRow)]]),
    entries: new Map(entries.map((entry) => [entry.id, entry])),
    latestIntervalEndMs: ends.length === 0 ? null : Math.max(...ends),
  };
};

const byStart = (a: TimeEntry, b: TimeEntry) =>
  (a.startedAtMs ?? -1) - (b.startedAtMs ?? -1) || a.id.localeCompare(b.id);

const updateTask = (
  items: ReadonlyArray<BoardItem>,
  taskId: string,
  update: (item: BoardItem) => BoardItem,
): BoardItem[] => items.map((item) => (item.task.id === taskId ? update(item) : item));

/** Adds `sign` times the entry's time to its task's totals on the board. */
const countEntry = (items: ReadonlyArray<BoardItem>, entry: TimeEntry, sign: 1 | -1, day: string) =>
  updateTask(items, entry.taskId, (item) => ({
    ...item,
    task: { ...item.task, trackedTotalMs: item.task.trackedTotalMs + sign * entry.durationMs },
    trackedOnDayMs: item.trackedOnDayMs + (entry.day === day ? sign * entry.durationMs : 0),
    entries:
      sign === 1
        ? entry.day === day
          ? [...item.entries, entry].sort(byStart)
          : item.entries
        : item.entries.filter((e) => e.id !== entry.id),
  }));

/** The board for `day` after one change. */
const applyChange = (items: ReadonlyArray<BoardItem>, change: Change, day: string): BoardItem[] => {
  switch (change._tag) {
    case "UpdateTaskContent":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, ...change.after } }));
    case "SetTaskPosition":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, position: change.position } }));
    case "SetTaskPresence":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, presence: change.to } }));
    case "DeleteTask":
      return items.filter((item) => item.task.id !== change.task.id);
    case "SetStatus":
      return updateTask(items, change.taskId, (item) => ({
        ...item,
        task: { ...item.task, status: change.to, doneDay: change.doneDay },
      }));
    case "AppendTransition":
      return change.day > day
        ? [...items]
        : updateTask(items, change.taskId, (item) => ({ ...item, statusAsOfDay: change.to }));
    case "StartTimer":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, runningSinceMs: change.atMs } }));
    case "StopTimer":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, runningSinceMs: null } }));
    case "CorrectTimerStart":
      return updateTask(items, change.taskId, (item) => ({ ...item, task: { ...item.task, runningSinceMs: change.to } }));
    case "InsertEntry":
      return countEntry(items, change.entry, 1, day);
    case "UpdateEntry":
      return countEntry(countEntry(items, change.before, -1, day), change.after, 1, day);
    case "DeleteEntry":
      return countEntry(items, change.entry, -1, day);
    case "UpdateDay":
      if (change.after.day !== day) return [...items];
      if (change.after.kind === "unplanned") return items.filter((item) => item.task.id !== change.after.taskId);
      return updateTask(items, change.after.taskId, (item) => ({
        ...item,
        kind: change.after.kind,
        position: change.after.position,
        plannedMinutes: change.after.plannedMinutes,
      }));
    case "DeleteDay":
      return change.row.day === day ? items.filter((item) => item.task.id !== change.row.taskId) : [...items];
    case "SetTaskLabels":
      return updateTask(items, change.taskId, (item) => ({
        ...item,
        // Labels added here are not on the board yet; they show once saved.
        task: { ...item.task, labels: item.task.labels.filter((label) => change.after.includes(label.id)) },
      }));
    // A task or row that is not on this board yet shows once saved; the schedule and time off are not on a board.
    case "InsertTask":
    case "InsertDay":
    case "InsertLabel":
    case "PutWorkSchedule":
    case "DeleteWorkSchedule":
    case "PutTimeOff":
    case "DeleteTimeOff":
    case "PutBalanceStart":
    case "DeleteBalanceStart":
    case "PutBalanceCorrection":
    case "DeleteBalanceCorrection":
    case "InsertCheckedDay":
    case "DeleteCheckedDay":
      return [...items];
  }
};

/**
 * The board for `day` after `commands`, or unchanged when `decide` refuses one
 * of them: the executor then writes none of them either.
 */
export const projectBoard = (
  items: ReadonlyArray<BoardItem>,
  commands: ReadonlyArray<Command>,
  day: string,
  nowMs: number,
  zone: DateTime.TimeZone,
): BoardItem[] => {
  let board = [...items];
  for (const command of commands) {
    const result = decide(command, boardContext(board, day), { nowMs, zone, origin: userOrigin, idPrefix: "pending" });
    // The executor refuses it too and nothing is saved, so the board stays as it was.
    if (Result.isFailure(result)) return [...items];
    for (const change of result.success) board = applyChange(board, change, day);
  }
  return board.sort((a, b) => a.position - b.position || a.task.id.localeCompare(b.task.id));
};
