import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Time off. Existing tables do not change, and no row is written: without a
 * source that has time off, every day keeps the hours of the work schedule.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per entry of a source (an integration), under the source's own id,
  // so an entry edited or moved there is the same row here. It covers every
  // day from `start_day` to `end_day`, each by `portion`: all of the day, half
  // of its hours, or `minutes` of them. It has no time of day. `weekends`
  // 'skip' leaves the Saturdays and Sundays in the range as they are.
  yield* sql`
    CREATE TABLE time_off (
      source    TEXT NOT NULL,
      source_id TEXT NOT NULL,
      start_day TEXT NOT NULL,
      end_day   TEXT NOT NULL,
      portion   TEXT NOT NULL CHECK (portion IN ('full', 'half', 'hours')),
      minutes   INTEGER CHECK (minutes BETWEEN 1 AND 1440),
      weekends  TEXT NOT NULL CHECK (weekends IN ('skip', 'include')),
      kind      TEXT NOT NULL,
      note      TEXT,
      PRIMARY KEY (source, source_id),
      CHECK (end_day >= start_day),
      CHECK ((portion = 'hours') = (minutes IS NOT NULL))
    ) STRICT, WITHOUT ROWID`;
});
