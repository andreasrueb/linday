import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The initial schema. Every rule a single row can express is a constraint
 * here; rules across rows live in `decide` (`@linday/shared`).
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE tasks (
      id               TEXT PRIMARY KEY NOT NULL,
      title            TEXT NOT NULL CHECK (length(trim(title)) > 0),
      description      TEXT,
      estimate_minutes INTEGER CHECK (estimate_minutes IS NULL OR estimate_minutes >= 0),
      position         REAL NOT NULL,
      status           TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'started', 'done')),
      running_since_ms INTEGER,
      done_at_ms       INTEGER,
      done_day         TEXT,
      created_at_ms    INTEGER NOT NULL,
      updated_at_ms    INTEGER NOT NULL,
      -- only a started task can run
      CHECK (running_since_ms IS NULL OR status = 'started'),
      -- a task is done exactly when it has a completion time and day
      CHECK ((status = 'done') = (done_at_ms IS NOT NULL)),
      CHECK ((done_at_ms IS NULL) = (done_day IS NULL))
    ) STRICT`;
  // At most one running timer: every running row has the same index key.
  yield* sql`CREATE UNIQUE INDEX tasks_one_running ON tasks ((1)) WHERE running_since_ms IS NOT NULL`;
  yield* sql`CREATE INDEX tasks_position ON tasks (position, id)`;

  yield* sql`
    CREATE TABLE task_days (
      task_id         TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      day             TEXT NOT NULL,
      kind            TEXT NOT NULL CHECK (kind IN ('planned', 'carried', 'worked', 'unplanned')),
      position        REAL NOT NULL,
      planned_minutes INTEGER CHECK (planned_minutes IS NULL OR planned_minutes >= 0),
      created_at_ms   INTEGER NOT NULL,
      PRIMARY KEY (task_id, day),
      -- only a plan has a budget
      CHECK (kind IN ('planned', 'carried') OR planned_minutes IS NULL)
    ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX task_days_day ON task_days (day, position, task_id)`;

  yield* sql`
    CREATE TABLE time_entries (
      id            TEXT PRIMARY KEY NOT NULL,
      task_id       TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      day           TEXT NOT NULL,
      started_at_ms INTEGER,
      ended_at_ms   INTEGER,
      duration_ms   INTEGER NOT NULL CHECK (duration_ms > 0),
      source        TEXT NOT NULL CHECK (source IN ('timer', 'manual', 'integration')),
      -- an interval has both ends or neither
      CHECK ((started_at_ms IS NULL) = (ended_at_ms IS NULL)),
      -- an interval's duration is exactly its length
      CHECK (started_at_ms IS NULL OR (ended_at_ms > started_at_ms AND duration_ms = ended_at_ms - started_at_ms)),
      -- only integrations store duration-only entries
      CHECK (started_at_ms IS NOT NULL OR source = 'integration')
    ) STRICT`;
  yield* sql`CREATE INDEX time_entries_task ON time_entries (task_id, day, started_at_ms)`;
  yield* sql`CREATE INDEX time_entries_day ON time_entries (day, started_at_ms)`;
  // The clock frontier (latest end) and interval overlap checks scan by end.
  yield* sql`CREATE INDEX time_entries_end ON time_entries (ended_at_ms) WHERE ended_at_ms IS NOT NULL`;

  yield* sql`
    CREATE TABLE task_transitions (
      seq         INTEGER PRIMARY KEY,
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      from_status TEXT NOT NULL CHECK (from_status IN ('ready', 'started', 'done')),
      to_status   TEXT NOT NULL CHECK (to_status IN ('ready', 'started', 'done')),
      at_ms       INTEGER NOT NULL,
      day         TEXT NOT NULL,
      CHECK (from_status != to_status)
    ) STRICT`;
  yield* sql`CREATE INDEX task_transitions_task ON task_transitions (task_id, seq)`;
  yield* sql`CREATE INDEX task_transitions_day ON task_transitions (day, to_status)`;

  yield* sql`
    CREATE TABLE labels (
      id       TEXT PRIMARY KEY NOT NULL,
      name     TEXT NOT NULL CHECK (length(trim(name)) > 0),
      name_key TEXT NOT NULL UNIQUE,
      color    TEXT NOT NULL
    ) STRICT`;
  yield* sql`
    CREATE TABLE task_labels (
      task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, label_id)
    ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX task_labels_label ON task_labels (label_id)`;
});
