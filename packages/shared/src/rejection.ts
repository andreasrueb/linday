import * as Schema from "effect/Schema";

export const OwnedField = Schema.Literals(["title", "description", "estimate", "labels", "completion", "existence"]);
export type OwnedField = typeof OwnedField.Type;

/** Something a change writes that an integration can own. */
export const Target = Schema.Union([
  Schema.TaggedStruct("TaskField", { taskId: Schema.String, field: OwnedField }),
  Schema.TaggedStruct("Entry", { entryId: Schema.String }),
]);
export type Target = typeof Target.Type;

export const RejectionReason = Schema.Union([
  /** The command does not match its schema, e.g. a blank title. */
  Schema.TaggedStruct("InvalidInput", { message: Schema.String }),
  Schema.TaggedStruct("TaskNotFound", { taskId: Schema.String }),
  Schema.TaggedStruct("TaskIsDone", { taskId: Schema.String }),
  Schema.TaggedStruct("NotRunning", { taskId: Schema.String }),
  Schema.TaggedStruct("EntryNotFound", { entryId: Schema.String }),
  Schema.TaggedStruct("LabelNotFound", { labelId: Schema.String }),
  /** An id reused with a different payload. */
  Schema.TaggedStruct("IdConflict", { id: Schema.String }),
  Schema.TaggedStruct("LabelExists", { name: Schema.String }),
  /** The clock is before recorded time, so starting now would overlap it. */
  Schema.TaggedStruct("ClockMovedBackwards", {}),
  /** An interval that is empty, reversed, or ends in the future. */
  Schema.TaggedStruct("InvalidInterval", {}),
  Schema.TaggedStruct("TimeOverlap", {}),
  Schema.TaggedStruct("CrossesMidnight", {}),
  /** An interval edit on a duration-only entry, or the other way round. */
  Schema.TaggedStruct("EntryShapeMismatch", { entryId: Schema.String }),
  /** Only an integration may write duration-only entries. */
  Schema.TaggedStruct("IntegrationOnly", {}),
  Schema.TaggedStruct("OwnedByIntegration", { target: Target, integrationId: Schema.String }),
  /** A new task from the user while an integration's items are the tasks (Linear's issues). */
  Schema.TaggedStruct("TasksFromIntegration", { integrationId: Schema.String }),
  /** A work schedule whose times do not fit together, e.g. a break before the day starts. */
  Schema.TaggedStruct("InvalidSchedule", { message: Schema.String }),
  /** Time off that does not fit together, e.g. ending before it starts. */
  Schema.TaggedStruct("InvalidTimeOff", { message: Schema.String }),
  /** A balance start or correction that cannot be saved, e.g. a correction of no hours. */
  Schema.TaggedStruct("InvalidBalance", { message: Schema.String }),
  /** The data was replaced by an import or reset; the app has to reload first. */
  Schema.TaggedStruct("StorageReplaced", {}),
]);
export type RejectionReason = typeof RejectionReason.Type;

/** An expected refusal of a command; nothing was written. */
export class CommandRejected extends Schema.TaggedError<CommandRejected>()("CommandRejected", {
  reason: RejectionReason,
}) {
  override get message() {
    return `Command rejected: ${this.reason._tag}`;
  }
}
