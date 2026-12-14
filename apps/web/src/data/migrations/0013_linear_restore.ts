import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Imported issue links must not control local tasks until the owner connects.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE pending_linear_restore (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL CHECK (json_valid(payload))
  ) STRICT`;
});
