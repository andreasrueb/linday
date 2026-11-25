import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The work schedule. Existing tables do not change. No row is written: while
 * the table is empty the default of `@linday/shared` applies, so a reset or an
 * older backup needs no seed.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per version of the schedule: the minutes to work on each weekday
  // from `effective_from` until the next version starts, and the usual break.
  yield* sql`
    CREATE TABLE work_schedules (
      effective_from TEXT PRIMARY KEY NOT NULL,
      mon_minutes    INTEGER NOT NULL CHECK (mon_minutes BETWEEN 0 AND 1440),
      tue_minutes    INTEGER NOT NULL CHECK (tue_minutes BETWEEN 0 AND 1440),
      wed_minutes    INTEGER NOT NULL CHECK (wed_minutes BETWEEN 0 AND 1440),
      thu_minutes    INTEGER NOT NULL CHECK (thu_minutes BETWEEN 0 AND 1440),
      fri_minutes    INTEGER NOT NULL CHECK (fri_minutes BETWEEN 0 AND 1440),
      sat_minutes    INTEGER NOT NULL CHECK (sat_minutes BETWEEN 0 AND 1440),
      sun_minutes    INTEGER NOT NULL CHECK (sun_minutes BETWEEN 0 AND 1440),
      break_minutes  INTEGER NOT NULL CHECK (break_minutes BETWEEN 0 AND 1440)
    ) STRICT, WITHOUT ROWID`;
});
