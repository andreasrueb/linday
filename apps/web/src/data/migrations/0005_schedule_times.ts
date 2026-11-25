import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * When a working day usually starts and when its break does, in minutes after
 * midnight. Both are optional: a version saved before this has neither.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE work_schedules
    ADD COLUMN start_minutes INTEGER CHECK (start_minutes IS NULL OR start_minutes BETWEEN 0 AND 1440)`;
  yield* sql`
    ALTER TABLE work_schedules
    ADD COLUMN break_start_minutes INTEGER
      CHECK (break_start_minutes IS NULL OR break_start_minutes BETWEEN 0 AND 1440)`;
});
