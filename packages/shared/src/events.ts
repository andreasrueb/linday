import type { Change, TaskContent } from "./changes";
import type { DayKind, TaskStatus, TimeEntry } from "./model";
import { isPlanKind } from "./model";

/** Time an entry contributes to a day. */
export interface DayTime {
  readonly day: string;
  readonly durationMs: number;
}

/**
 * What happened, for integrations. Derived from changes only, so every write
 * path produces the same events.
 */
export type DomainEvent =
  | { readonly _tag: "TaskCreated"; readonly taskId: string }
  | {
      readonly _tag: "TaskChanged";
      readonly taskId: string;
      readonly before: Partial<TaskContent & { readonly labelIds: ReadonlyArray<string> }>;
      readonly after: Partial<TaskContent & { readonly labelIds: ReadonlyArray<string> }>;
    }
  | { readonly _tag: "TaskStatusChanged"; readonly taskId: string; readonly from: TaskStatus; readonly to: TaskStatus }
  /** `removedTimeByDay`: tracked milliseconds the deletion removed, per day. */
  | { readonly _tag: "TaskDeleted"; readonly taskId: string; readonly removedTimeByDay: Readonly<Record<string, number>> }
  | { readonly _tag: "TimerStarted"; readonly taskId: string; readonly atMs: number }
  /** `midnight`: the timer stopped at the first midnight after its start, whatever command ran. */
  | {
      readonly _tag: "TimerStopped";
      readonly taskId: string;
      readonly startedAtMs: number;
      readonly atMs: number;
      readonly midnight: boolean;
    }
  | { readonly _tag: "TimerStartCorrected"; readonly taskId: string; readonly from: number; readonly to: number }
  | { readonly _tag: "TimerDiscarded"; readonly taskId: string; readonly startedAtMs: number }
  | { readonly _tag: "TimeEntryAdded"; readonly entryId: string; readonly taskId: string; readonly time: DayTime }
  | {
      readonly _tag: "TimeEntryChanged";
      readonly entryId: string;
      readonly taskId: string;
      readonly before: DayTime;
      readonly after: DayTime;
    }
  | { readonly _tag: "TimeEntryDeleted"; readonly entryId: string; readonly taskId: string; readonly time: DayTime }
  | { readonly _tag: "DayPlanned"; readonly taskId: string; readonly day: string }
  | { readonly _tag: "DayUnplanned"; readonly taskId: string; readonly day: string };

const dayTime = (entry: TimeEntry): DayTime => ({ day: entry.day, durationMs: entry.durationMs });

const contentDiff = (before: TaskContent, after: TaskContent) => {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of ["title", "description", "estimateMinutes"] as const) {
    if (before[key] !== after[key]) {
      b[key] = before[key];
      a[key] = after[key];
    }
  }
  return { before: b as Partial<TaskContent>, after: a as Partial<TaskContent> };
};

const wasPlan = (kind: DayKind | undefined) => kind !== undefined && isPlanKind(kind);

/** The events a list of changes amounts to, in order. */
export const eventsOf = (changes: ReadonlyArray<Change>): DomainEvent[] =>
  changes.flatMap((change): DomainEvent[] => {
    switch (change._tag) {
      case "InsertTask":
        return [{ _tag: "TaskCreated", taskId: change.task.id }];
      case "UpdateTaskContent": {
        const diff = contentDiff(change.before, change.after);
        return Object.keys(diff.after).length === 0 ? [] : [{ _tag: "TaskChanged", taskId: change.taskId, ...diff }];
      }
      case "SetTaskLabels":
        return [
          {
            _tag: "TaskChanged",
            taskId: change.taskId,
            before: { labelIds: change.before },
            after: { labelIds: change.after },
          },
        ];
      case "SetStatus":
        return [{ _tag: "TaskStatusChanged", taskId: change.taskId, from: change.from, to: change.to }];
      case "DeleteTask": {
        const removed: Record<string, number> = {};
        for (const entry of change.entries) removed[entry.day] = (removed[entry.day] ?? 0) + entry.durationMs;
        return [{ _tag: "TaskDeleted", taskId: change.task.id, removedTimeByDay: removed }];
      }
      case "StartTimer":
        return [{ _tag: "TimerStarted", taskId: change.taskId, atMs: change.atMs }];
      case "StopTimer":
        return [
          change.discarded
            ? { _tag: "TimerDiscarded", taskId: change.taskId, startedAtMs: change.startedAtMs }
            : {
                _tag: "TimerStopped",
                taskId: change.taskId,
                startedAtMs: change.startedAtMs,
                atMs: change.atMs,
                midnight: change.midnight,
              },
        ];
      case "CorrectTimerStart":
        return [{ _tag: "TimerStartCorrected", taskId: change.taskId, from: change.from, to: change.to }];
      case "InsertEntry":
        return [
          { _tag: "TimeEntryAdded", entryId: change.entry.id, taskId: change.entry.taskId, time: dayTime(change.entry) },
        ];
      case "UpdateEntry":
        return [
          {
            _tag: "TimeEntryChanged",
            entryId: change.before.id,
            taskId: change.before.taskId,
            before: dayTime(change.before),
            after: dayTime(change.after),
          },
        ];
      case "DeleteEntry":
        return [
          { _tag: "TimeEntryDeleted", entryId: change.entry.id, taskId: change.entry.taskId, time: dayTime(change.entry) },
        ];
      case "InsertDay":
        return change.row.kind === "planned" ? [{ _tag: "DayPlanned", taskId: change.row.taskId, day: change.row.day }] : [];
      case "UpdateDay": {
        const { before, after } = change;
        if (after.kind === "planned" && before.kind !== "planned") {
          return [{ _tag: "DayPlanned", taskId: after.taskId, day: after.day }];
        }
        if (wasPlan(before.kind) && !isPlanKind(after.kind)) {
          return [{ _tag: "DayUnplanned", taskId: after.taskId, day: after.day }];
        }
        return [];
      }
      case "DeleteDay":
        return wasPlan(change.row.kind) ? [{ _tag: "DayUnplanned", taskId: change.row.taskId, day: change.row.day }] : [];
      case "AppendTransition":
      case "SetTaskPosition":
      case "SetTaskPresence":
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
        return [];
    }
  });
