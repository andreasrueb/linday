import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tables for the Everhour integration (desktop app only). The connection and
 * its key use `integration_connections` and `integration_secrets`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Which Everhour task a linday task books to. Several linday tasks may book to
  // one Everhour task ("Standup [OPS-7]"), so this is not `integration_task_links`,
  // which allows one task per remote record. `everhour_task_id` NULL: never book
  // this task. No foreign key to tasks: a deleted task's time is still taken back.
  yield* sql`
    CREATE TABLE everhour_task_links (
      task_id            TEXT PRIMARY KEY NOT NULL,
      everhour_task_id   TEXT,
      everhour_task_name TEXT,
      matched_by         TEXT NOT NULL CHECK (matched_by IN ('key', 'picked', 'skipped')),
      CHECK ((matched_by = 'skipped') = (everhour_task_id IS NULL)),
      CHECK ((everhour_task_id IS NULL) = (everhour_task_name IS NULL))
    ) STRICT`;

  // Per linday task and day: how much of Everhour's record linday put there
  // (`booked_s`, by the mirrored timer or by corrections), and whether the day
  // still has to be compared. `refused`: Everhour refused the change (a locked
  // day, a completed task); `note` says why. `version` counts local changes, so a sync that
  // ran while the day changed again leaves it dirty. `pending_*`: a correction
  // whose answer was lost, looked up in the record's history before anything
  // else is sent.
  yield* sql`
    CREATE TABLE everhour_bookings (
      task_id         TEXT NOT NULL,
      day             TEXT NOT NULL,
      booked_s        INTEGER NOT NULL DEFAULT 0,
      state           TEXT NOT NULL CHECK (state IN ('dirty', 'synced', 'refused')),
      note            TEXT,
      version         INTEGER NOT NULL DEFAULT 0,
      pending_delta_s INTEGER,
      pending_since   TEXT,
      PRIMARY KEY (task_id, day),
      CHECK ((pending_delta_s IS NULL) = (pending_since IS NULL))
    ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX everhour_bookings_state ON everhour_bookings (state)`;

  // linday timer runs to mirror in Everhour, oldest first. `wanted`: started in
  // linday, not yet in Everhour. `running`: the Everhour timer runs for it
  // (`started_at` is Everhour's UTC start, which identifies the timer).
  // `stopping`: stopped in linday, Everhour's timer still to stop and count.
  // `cancelled`: stopped in linday while still `wanted`; a start already on
  // its way to Everhour is stopped when its answer comes back.
  // `history_after`: the newest history entry of the run's record right after
  // it started; the run's own booking comes after it (a run the start replaced
  // may land on the same record in the same second).
  yield* sql`
    CREATE TABLE everhour_timer_runs (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id          TEXT NOT NULL,
      started_at_ms    INTEGER NOT NULL,
      phase            TEXT NOT NULL CHECK (phase IN ('wanted', 'cancelled', 'running', 'stopping')),
      day              TEXT,
      everhour_task_id TEXT,
      started_at       TEXT,
      history_after    INTEGER,
      CHECK ((phase IN ('wanted', 'cancelled')) = (started_at IS NULL)),
      CHECK ((started_at IS NULL) = (everhour_task_id IS NULL)),
      CHECK ((started_at IS NULL) = (day IS NULL))
    ) STRICT`;

  // Everhour's totals of the user's recent days, per Everhour task and day,
  // as last read. Everhour is the source of truth for time: what it holds
  // beyond linday's share shows in linday as an entry owned by Everhour.
  yield* sql`
    CREATE TABLE everhour_records (
      everhour_task_id   TEXT NOT NULL,
      everhour_task_name TEXT NOT NULL,
      day                TEXT NOT NULL,
      seconds            INTEGER NOT NULL,
      PRIMARY KEY (everhour_task_id, day)
    ) STRICT, WITHOUT ROWID`;
});
