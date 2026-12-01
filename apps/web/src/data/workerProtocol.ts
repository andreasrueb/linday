import * as Schema from "effect/Schema";

/** The database worker's message when it cannot open the database (db.worker.ts). */
export const OPEN_FAILED = "linday:open-failed";

export const OpenFailedMessage = Schema.Tuple([
  Schema.Literal(OPEN_FAILED),
  Schema.Struct({ name: Schema.String, message: Schema.String }),
]);
