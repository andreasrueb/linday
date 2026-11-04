import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tables for integrations (Linear first). Provider-neutral: an integration is
 * named by `integration_id`, and links are keyed by task id so one integration
 * can read another's link. Core tables do not change.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per connected integration: its settings as JSON and how the last sync went.
  yield* sql`
    CREATE TABLE integration_connections (
      integration_id  TEXT PRIMARY KEY NOT NULL,
      settings        TEXT NOT NULL CHECK (json_valid(settings)),
      last_sync_at_ms INTEGER,
      last_error      TEXT
    ) STRICT`;

  // Credentials, apart from the settings so no listing or export ever shows them.
  // `scheme` says how `secret` is stored: as typed, or encrypted with a key from
  // the macOS Keychain by the desktop app (`data/secrets.ts`).
  yield* sql`
    CREATE TABLE integration_secrets (
      integration_id TEXT PRIMARY KEY NOT NULL
                     REFERENCES integration_connections(integration_id) ON DELETE CASCADE,
      scheme         TEXT NOT NULL CHECK (scheme IN ('plain', 'keychain')),
      secret         TEXT NOT NULL
    ) STRICT`;

  // A task that mirrors a remote record. No foreign key to tasks on purpose: a
  // link whose task is gone records that the user deleted the task, so the
  // record is not imported again.
  yield* sql`
    CREATE TABLE integration_task_links (
      integration_id TEXT NOT NULL,
      task_id        TEXT NOT NULL,
      external_id    TEXT NOT NULL,
      remote         TEXT NOT NULL CHECK (json_valid(remote)),
      state          TEXT NOT NULL CHECK (state IN ('linked', 'detached')),
      PRIMARY KEY (integration_id, task_id),
      UNIQUE (integration_id, external_id)
    ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX integration_task_links_task ON integration_task_links (task_id)`;
});
