import * as Schema from "effect/Schema";

export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()("TaskNotFound", {
  id: Schema.String,
}) {}

export class CycleItemNotFound extends Schema.TaggedError<CycleItemNotFound>()(
  "CycleItemNotFound",
  { id: Schema.String },
) {}

export class TimeEntryNotFound extends Schema.TaggedError<TimeEntryNotFound>()(
  "TimeEntryNotFound",
  { id: Schema.String },
) {}

/**
 * Timers start and stop only with the item's status: a running entry cannot
 * be given an end by hand, and a finished one cannot be reopened.
 */
export class TimeEntryEditRejected extends Schema.TaggedError<TimeEntryEditRejected>()(
  "TimeEntryEditRejected",
  { reason: Schema.Literals(["running", "finished"]) },
) {
  override get message() {
    return this.reason === "running"
      ? "A running time entry stops when its item leaves In Progress"
      : "A finished time entry cannot be reopened";
  }
}

export class SnapshotInvalid extends Schema.TaggedError<SnapshotInvalid>()("SnapshotInvalid", {
  issues: Schema.Array(Schema.String),
}) {}
