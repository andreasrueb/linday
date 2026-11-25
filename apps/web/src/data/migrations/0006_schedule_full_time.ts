import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The full-time week a schedule's hours are a share of ("80% of 42h"), in
 * minutes. Optional: a version saved before this, or with hours typed as they
 * are, has none.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE work_schedules
    ADD COLUMN full_time_minutes INTEGER
      CHECK (full_time_minutes IS NULL OR full_time_minutes BETWEEN 1 AND 10080)`;
});
