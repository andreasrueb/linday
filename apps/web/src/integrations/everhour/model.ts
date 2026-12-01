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

export const EverhourAttention = Schema.Struct({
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
