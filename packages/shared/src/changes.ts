import type {
  BalanceCorrection,
  BalanceStart,
  Label,
  Task,
  TaskDay,
  TaskPresence,
  TaskStatus,
  TimeEntry,
  TimeOff,
  WorkSchedule,
} from "./model";

/*
 * What a command writes, as data. `decide` returns them in the order they are
 * applied; each one is a single statement. They carry the values before and
 * after, so events and ownership checks need nothing else.
 */

/** The task fields a user edits. */
export interface TaskContent {
  readonly title: string;
  readonly description: string | null;
  readonly estimateMinutes: number | null;
}

export type Change =
  | { readonly _tag: "InsertTask"; readonly task: Task }
  | {
      readonly _tag: "UpdateTaskContent";
      readonly taskId: string;
      readonly before: TaskContent;
      readonly after: TaskContent;
      readonly updatedAtMs: number;
    }
  | { readonly _tag: "SetTaskPosition"; readonly taskId: string; readonly position: number }
  | { readonly _tag: "SetTaskPresence"; readonly taskId: string; readonly from: TaskPresence; readonly to: TaskPresence }
  /** Deletes the task; its rows go with it. Lists what goes so it can be reported. */
  | {
      readonly _tag: "DeleteTask";
      readonly task: Task;
      readonly entries: ReadonlyArray<TimeEntry>;
      readonly days: ReadonlyArray<TaskDay>;
    }
  | {
      readonly _tag: "SetStatus";
      readonly taskId: string;
      readonly from: TaskStatus;
      readonly to: TaskStatus;
      readonly doneAtMs: number | null;
      readonly doneDay: string | null;
    }
  | {
      readonly _tag: "AppendTransition";
      readonly taskId: string;
      readonly from: TaskStatus;
      readonly to: TaskStatus;
      readonly atMs: number;
      readonly day: string;
    }
  | { readonly _tag: "StartTimer"; readonly taskId: string; readonly atMs: number }
  /**
   * Clears the running segment; `discarded` when no time was kept for it,
   * `midnight` when it ended at the first midnight after its start, by the
   * rule and not by whoever issued the command.
   */
  | {
      readonly _tag: "StopTimer";
      readonly taskId: string;
      readonly startedAtMs: number;
      readonly atMs: number;
      readonly discarded: boolean;
      readonly midnight: boolean;
    }
  | { readonly _tag: "CorrectTimerStart"; readonly taskId: string; readonly from: number; readonly to: number }
  | { readonly _tag: "InsertEntry"; readonly entry: TimeEntry }
  | { readonly _tag: "UpdateEntry"; readonly before: TimeEntry; readonly after: TimeEntry }
  | { readonly _tag: "DeleteEntry"; readonly entry: TimeEntry }
  | { readonly _tag: "InsertDay"; readonly row: TaskDay }
  | { readonly _tag: "UpdateDay"; readonly before: TaskDay; readonly after: TaskDay }
  | { readonly _tag: "DeleteDay"; readonly row: TaskDay }
  | { readonly _tag: "InsertLabel"; readonly label: Label }
  | {
      readonly _tag: "SetTaskLabels";
      readonly taskId: string;
      readonly before: ReadonlyArray<string>;
      readonly after: ReadonlyArray<string>;
    }
  /** Inserts the version, or replaces `before`, which starts on the same day. */
  | { readonly _tag: "PutWorkSchedule"; readonly before: WorkSchedule | null; readonly after: WorkSchedule }
  | { readonly _tag: "DeleteWorkSchedule"; readonly schedule: WorkSchedule }
  /** Inserts the entry, or replaces `before`, which has the same source and id. */
  | { readonly _tag: "PutTimeOff"; readonly before: TimeOff | null; readonly after: TimeOff }
  | { readonly _tag: "DeleteTimeOff"; readonly timeOff: TimeOff }
  /** Sets the one start of the balance, replacing `before`. */
  | { readonly _tag: "PutBalanceStart"; readonly before: BalanceStart | null; readonly after: BalanceStart }
  | { readonly _tag: "DeleteBalanceStart"; readonly start: BalanceStart }
  /** Inserts the correction, or replaces `before`, which has the same id. */
  | { readonly _tag: "PutBalanceCorrection"; readonly before: BalanceCorrection | null; readonly after: BalanceCorrection }
  | { readonly _tag: "DeleteBalanceCorrection"; readonly correction: BalanceCorrection }
  | { readonly _tag: "InsertCheckedDay"; readonly day: string }
  | { readonly _tag: "DeleteCheckedDay"; readonly day: string };
