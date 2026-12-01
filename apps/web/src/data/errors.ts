import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** A backup file that cannot be imported, with every problem found. */
export class SnapshotInvalid extends Schema.TaggedError<SnapshotInvalid>()("SnapshotInvalid", {
  issues: Schema.Array(Schema.String),
}) {}

/** The database was written by a newer release, with migrations this one does not know; it is not opened. */
export class DatabaseNewer extends Schema.TaggedError<DatabaseNewer>()("DatabaseNewer", {
  /** The last migration the database has. */
  storedMigration: Schema.Int,
  /** The last migration this release knows. */
  knownMigration: Schema.Int,
}) {}

/** The database worker could not open the storage, e.g. while another tab or window holds it. */
export class DatabaseUnavailable extends Schema.TaggedError<DatabaseUnavailable>()("DatabaseUnavailable", {
  /** The DOMException's name, e.g. "NoModificationAllowedError". */
  name: Schema.String,
  message: Schema.String,
}) {}

/**
 * Bytes that cannot be read as a database: not an SQLite file (`NotSqlite`),
 * or one SQLite reports as damaged (`Damaged`); `detail` says what was found.
 */
export class DatabaseFileUnreadable extends Schema.TaggedError<DatabaseFileUnreadable>()("DatabaseFileUnreadable", {
  reason: Schema.Literals(["NotSqlite", "Damaged"]),
  detail: Schema.String,
}) {}

/**
 * An error's message with the messages of its causes, for a bug report:
 * e.g. "Failed to execute statement: database disk image is malformed".
 */
export const detailOf = (error: unknown): string => {
  const parts: Array<string> = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && current !== null && depth < 8; depth++) {
    const message = current instanceof Error ? current.message : typeof current === "string" ? current : undefined;
    if (message !== undefined && message !== "" && !parts.includes(message)) parts.push(message);
    current = Predicate.hasProperty(current, "cause") ? current.cause : undefined;
  }
  return parts.length > 0 ? parts.join(": ") : String(error);
};
