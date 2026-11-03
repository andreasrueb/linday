import * as Schema from "effect/Schema";

/** A backup file that cannot be imported, with every problem found. */
export class SnapshotInvalid extends Schema.TaggedError<SnapshotInvalid>()("SnapshotInvalid", {
  issues: Schema.Array(Schema.String),
}) {}
