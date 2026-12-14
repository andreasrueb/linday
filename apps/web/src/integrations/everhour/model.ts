import * as Schema from "effect/Schema";

/*
 * What the Everhour sync hands to the screens: the connection, a task's
 * choice, the days that need the user, and the refusals of its operations.
 */

export const EverhourSettings = Schema.Struct({
  userId: Schema.Number,
  userName: Schema.String,
  teamName: Schema.String,
  /** Everhour does not let this account read time off (403 or 404); tracking works all the same. */
  timeOffUnavailable: Schema.optional(Schema.Boolean),
});
export type EverhourSettings = typeof EverhourSettings.Type;
export const SettingsJson = Schema.fromJsonString(EverhourSettings);

/** The connection as the settings page shows it; never includes the key. */
export const EverhourConnection = Schema.Struct({
  ...EverhourSettings.fields,
  lastSyncAtMs: Schema.NullOr(Schema.Int),
  lastError: Schema.NullOr(Schema.String),
});
export type EverhourConnection = typeof EverhourConnection.Type;

export const MatchedBy = Schema.Literals(["key", "picked", "skipped"]);

/** Where a task's time goes: an Everhour task, or nowhere (`skipped`). */
export const EverhourTaskLink = Schema.Struct({
  everhourTaskId: Schema.NullOr(Schema.String),
  everhourTaskName: Schema.NullOr(Schema.String),
  matchedBy: MatchedBy,
});
export type EverhourTaskLink = typeof EverhourTaskLink.Type;

/** A day whose change Everhour refused (a locked day, a completed task). */
export const AttentionRow = Schema.Struct({
  taskId: Schema.String,
  title: Schema.NullOr(Schema.String),
  day: Schema.String,
  bookedS: Schema.Int,
  state: Schema.Literal("refused"),
  note: Schema.NullOr(Schema.String),
  localMs: Schema.Int,
  /** When linday sends it again by itself; `null`: Everhour closed the day for good, only the user retries. */
  retryAtMs: Schema.NullOr(Schema.Int),
});

/** A task with time to send but no Everhour task yet (deleted tasks cannot get one). */
export const UnmatchedRow = Schema.Struct({
  taskId: Schema.String,
  title: Schema.String,
  days: Schema.Int,
  localMs: Schema.Int,
});

/** Time in Everhour on a task linday has none for. */
export const ElsewhereRow = Schema.Struct({
  everhourTaskName: Schema.String,
  day: Schema.String,
  seconds: Schema.Int,
});

/** A saved Everhour record below the amount Linday counted as booked. */
export const DifferenceRow = Schema.Struct({
  ...ElsewhereRow.fields,
  localDayS: Schema.Int,
  everhourDayS: Schema.Int,
  everhourTaskId: Schema.String,
  bookedS: Schema.Int,
});

export const EverhourAttention = Schema.Struct({
  differences: Schema.Array(DifferenceRow),
  refused: Schema.Array(AttentionRow),
  unmatched: Schema.Array(UnmatchedRow),
  elsewhere: Schema.Array(ElsewhereRow),
});
export type EverhourAttention = typeof EverhourAttention.Type;

/**
 * The key belongs to another Everhour account than the one linday holds
 * mappings, bookings and day totals of. Connecting with `startClean` forgets
 * them; `message` says what that discards.
 */
export class EverhourOtherAccount extends Schema.TaggedError<EverhourOtherAccount>()("EverhourOtherAccount", {
  message: Schema.String,
}) {}

/** Disconnecting would leave Everhour's timer running on a run linday mirrors; `disconnectAnyway` does. */
export class EverhourTimerNotStopped extends Schema.TaggedError<EverhourTimerNotStopped>()("EverhourTimerNotStopped", {
  message: Schema.String,
}) {}

/** Everhour only runs in the desktop app, which keeps its key in the macOS Keychain. */
export class EverhourDesktopOnly extends Schema.TaggedError<EverhourDesktopOnly>()("EverhourDesktopOnly", {
  message: Schema.String,
}) {}

/**
 * How a history import finds the linday task for an Everhour task's time:
 * `link` the task it books to already, `key` the Linear task its name ends
 * with, `follow` Linear's issue of that key taken in as a booked task (or, if
 * Linear lacks it, a new one), `new` a booked task under Everhour's name.
 * Skipped: `ambiguous` (several linday tasks book to it) and `unlinked` (the
 * booked task made for it once books elsewhere now, by the user's choice).
 */
export const ImportMatch = Schema.Literals(["link", "key", "follow", "new", "ambiguous", "unlinked"]);
export type ImportMatch = typeof ImportMatch.Type;

/** One Everhour task's time in an import's range. `taskTitle`: the linday task it lands on, when there is one already. */
export const ImportTaskRow = Schema.Struct({
  everhourTaskId: Schema.String,
  everhourTaskName: Schema.String,
  match: ImportMatch,
  seconds: Schema.Int,
  taskTitle: Schema.NullOr(Schema.String),
});
export type ImportTaskRow = typeof ImportTaskRow.Type;

/** What importing `from` to `to` would write, read from Everhour without writing anything. */
export const ImportPreview = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  /** The days it fills, the time and entries it adds there, and the booked tasks it makes (at most). */
  days: Schema.Int,
  seconds: Schema.Int,
  entries: Schema.Int,
  newTasks: Schema.Int,
  /**
   * Days with Everhour time of which nothing comes in, left as they are:
   * linday has time on them (`tracked`), or all of it is on tasks the import
   * skips or on none (`skippedTasks`).
   */
  skippedDays: Schema.Array(
    Schema.Struct({ day: Schema.String, seconds: Schema.Int, reason: Schema.Literals(["tracked", "skippedTasks"]) }),
  ),
  /** Time in Everhour without a task, which has nowhere to go. */
  withoutTaskSeconds: Schema.Int,
  tasks: Schema.Array(ImportTaskRow),
});
export type ImportPreview = typeof ImportPreview.Type;

/** One import as Settings lists it. `tasksMade`: the booked tasks it made, which Undo removes if they have nothing else. */
export const EverhourImport = Schema.Struct({
  id: Schema.String,
  fromDay: Schema.String,
  toDay: Schema.String,
  startedAtMs: Schema.Int,
  finishedAtMs: Schema.NullOr(Schema.Int),
  state: Schema.Literals(["running", "done", "cancelled"]),
  monthsTotal: Schema.Int,
  monthsDone: Schema.Int,
  days: Schema.Int,
  entries: Schema.Int,
  seconds: Schema.Int,
  tasksMade: Schema.Int,
});
export type EverhourImport = typeof EverhourImport.Type;

/** The imports, newest first, and the last day an import may fill now. */
export const EverhourImports = Schema.Struct({ lastDay: Schema.String, imports: Schema.Array(EverhourImport) });
export type EverhourImports = typeof EverhourImports.Type;

/** An import that started: its id and its months, earliest first. */
export const ImportStarted = Schema.Struct({
  id: Schema.String,
  months: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
});
export type ImportStarted = typeof ImportStarted.Type;

/** An import cannot go on: nothing to import in the range, it is gone, or linday refused a month's entries. */
export class EverhourImportRefused extends Schema.TaggedError<EverhourImportRefused>()("EverhourImportRefused", {
  message: Schema.String,
}) {}
