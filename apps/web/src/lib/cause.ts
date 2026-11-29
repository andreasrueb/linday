import * as Cause from "effect/Cause";

/** A cause in one line, for a person: its first, e.g. "DatabaseLocked: the database is open elsewhere". */
export const firstLineOf = (cause: Cause.Cause<unknown>): string => Cause.pretty(cause).split("\n")[0] ?? "";
