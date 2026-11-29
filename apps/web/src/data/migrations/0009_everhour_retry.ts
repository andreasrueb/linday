import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * When a day Everhour refused is sent again by itself. `refusals`: how often
 * in a row Everhour refused it, which sets the wait before the next try.
 * `retry_at_ms`: when that is; NULL while the day is not refused, and for a
 * day Everhour has closed for good (its team's policy locks it by date), which
 * is sent again only when the user asks. Days refused before this are sent
 * again at the next sync, which tells the two apart.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE everhour_bookings ADD COLUMN refusals INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE everhour_bookings ADD COLUMN retry_at_ms INTEGER`;
  yield* sql`UPDATE everhour_bookings SET refusals = 1, retry_at_ms = 0 WHERE state = 'refused'`;
});
