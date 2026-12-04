import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Everhour history imports: each run the user started, and the tasks and task
 * choices it made, so an import can be taken back as one. Its entries carry
 * the import's id (`everhour:import:<id>:...`). Nothing existing changes.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One import of the days `from_day` to `to_day`, a month at a time.
  // `running` until its last month is written (also when the app closed in
  // between), `cancelled` when the user stopped it; the counts are of what
  // was written.
  yield* sql`
    CREATE TABLE everhour_imports (
      id             TEXT PRIMARY KEY NOT NULL,
      from_day       TEXT NOT NULL,
      to_day         TEXT NOT NULL,
      started_at_ms  INTEGER NOT NULL,
      finished_at_ms INTEGER,
      state          TEXT NOT NULL CHECK (state IN ('running', 'done', 'cancelled')),
      months_total   INTEGER NOT NULL,
      months_done    INTEGER NOT NULL DEFAULT 0,
      days           INTEGER NOT NULL DEFAULT 0,
      entries        INTEGER NOT NULL DEFAULT 0,
      seconds        INTEGER NOT NULL DEFAULT 0,
      CHECK (from_day <= to_day),
      CHECK (months_done <= months_total)
    ) STRICT`;

  // What an import made: a task (`task`, the booked task for an Everhour task
  // linday had none for) or a task choice (`link`, the task's row in
  // `everhour_task_links`, to `everhour_task_id`). Undo takes back only what is
  // still as the import left it and has nothing else.
  yield* sql`
    CREATE TABLE everhour_import_made (
      import_id        TEXT NOT NULL,
      kind             TEXT NOT NULL CHECK (kind IN ('task', 'link')),
      task_id          TEXT NOT NULL,
      everhour_task_id TEXT NOT NULL,
      PRIMARY KEY (import_id, kind, task_id)
    ) STRICT, WITHOUT ROWID`;
});
