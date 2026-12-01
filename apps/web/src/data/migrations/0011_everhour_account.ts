import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whose Everhour state linday holds, where each booking went, and what a
 * correction whose answer was lost is checked against. Nothing is sent or
 * changed in Everhour by this: every booking keeps its amount and state.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // The Everhour account the mappings, bookings and day totals belong to. Kept
  // across a disconnect (the connection row is not), so that connecting again
  // tells the same account (resume) from another one (start clean), and the
  // first connection from a later one. The names are only shown; a connection
  // saved without one must not fail the migration, which would lock the user out.
  yield* sql`
    CREATE TABLE everhour_account (
      id        INTEGER PRIMARY KEY CHECK (id = 1),
      user_id   INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      team_name TEXT NOT NULL
    ) STRICT`;
  yield* sql`
    INSERT INTO everhour_account (id, user_id, user_name, team_name)
    SELECT 1, json_extract(settings, '$.userId'),
           COALESCE(json_extract(settings, '$.userName'), ''), COALESCE(json_extract(settings, '$.teamName'), '')
    FROM integration_connections
    WHERE integration_id = 'everhour' AND json_extract(settings, '$.userId') IS NOT NULL`;

  // Per task and day, how much of `everhour_bookings.booked_s` linday put on
  // which Everhour task, so time taken back comes off where it was booked even
  // after the task was moved to another Everhour task. The rest of `booked_s`
  // (time counted as booked at the first connection) has no place yet and
  // counts on the task's Everhour task. Existing bookings are placed on the
  // Everhour task their task books to now, which is where they were taken back
  // from before.
  yield* sql`
    CREATE TABLE everhour_booking_shares (
      task_id          TEXT NOT NULL,
      day              TEXT NOT NULL,
      everhour_task_id TEXT NOT NULL,
      booked_s         INTEGER NOT NULL,
      PRIMARY KEY (task_id, day, everhour_task_id)
    ) STRICT, WITHOUT ROWID`;
  yield* sql`
    INSERT INTO everhour_booking_shares (task_id, day, everhour_task_id, booked_s)
    SELECT b.task_id, b.day, l.everhour_task_id, b.booked_s
    FROM everhour_bookings b JOIN everhour_task_links l ON l.task_id = b.task_id
    WHERE l.everhour_task_id IS NOT NULL AND b.booked_s > 0`;

  // A correction whose answer was lost: the Everhour task it went to, and the
  // newest history entry of that record before it was sent (NULL: unknown, for
  // one sent before this; its time `pending_since` bounds it instead).
  yield* sql`ALTER TABLE everhour_bookings ADD COLUMN pending_task_id TEXT`;
  yield* sql`ALTER TABLE everhour_bookings ADD COLUMN pending_after INTEGER`;
  yield* sql`
    UPDATE everhour_bookings
    SET pending_task_id = (SELECT l.everhour_task_id FROM everhour_task_links l WHERE l.task_id = everhour_bookings.task_id)
    WHERE pending_delta_s IS NOT NULL`;
});
