import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Migrator from "effect/sql/Migrator";
import { AutomaticBackups, BackupFailed } from "./backups";
import { openImage } from "./databaseImage";
import { DatabaseNewer, detailOf } from "./errors";
import { migrations } from "./migrations";

/** The table where Effect's migrator records the migrations a database has. */
const MIGRATIONS_TABLE = "effect_sql_migrations";

/**
 * The last migration the database has, or `null` for a new one. Reads only:
 * nothing is created before it is known that this release may open the data.
 */
export const storedMigration = Effect.gen(function* () {
  const sql = yield* SqliteClient.SqliteClient;
  const tables = yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${MIGRATIONS_TABLE}`;
  if (tables.length === 0) return null;
  const [row] = yield* sql<{ latest: number | null }>`SELECT MAX(migration_id) AS latest FROM ${sql(MIGRATIONS_TABLE)}`;
  return row?.latest ?? null;
});

/**
 * The database file without the integrations' credentials, which no backup
 * holds (the desktop app keeps them encrypted with a Keychain key, but a copy
 * in a folder may travel further than the Keychain). Restoring reads no
 * integration table anyway: an import leaves them, and a sync connects again.
 * The rows are never copied, so no free page of the copy holds them either
 * (a DELETE would leave them there). Data found damaged on the way fails as
 * such (`DatabaseFileUnreadable`); a copy that cannot be made otherwise is a
 * backup that failed. Either way, nothing is migrated.
 */
const withoutSecrets = Effect.fnUntraced(
  function* (bytes: Uint8Array) {
    const copy = yield* openImage(bytes, { config: {}, withoutRowsOf: ["integration_secrets"] });
    return yield* copy.export;
  },
  Effect.scoped,
  Effect.provide(Reactivity.layer),
  Effect.catchTag("SqlError", (error) =>
    Effect.fail(new BackupFailed({ message: `Could not make a copy of the data before the update: ${detailOf(error)}` })),
  ),
);

/**
 * Whether this launch updates the data without the copy before it. Only the
 * user turns it on, for one launch, on the screen shown when that copy could
 * not be saved (`launchRequest.ts`); otherwise an update without a copy is refused.
 */
export const SkipCopyBeforeUpdate = Context.Reference<boolean>("linday/data/SkipCopyBeforeUpdate", {
  defaultValue: () => false,
});

/** The last migration `loader` knows. */
const knownMigration = (loader: Migrator.Loader) =>
  Effect.map(loader, (all) => all.reduce((latest, [id]) => Math.max(latest, id), 0));

/**
 * Opens the data for this release. Effect's migrator skips every migration
 * at or below the database's latest and never looks for newer ones, so a
 * database written by a newer release is refused here, before any write
 * (`DatabaseNewer`). A database with migrations pending is first saved as it
 * is, less the integrations' credentials (`AutomaticBackups.writeBeforeUpgrade`,
 * the desktop app's `backups` folder); if that fails, nothing is migrated,
 * unless the user chose to update without the copy (`SkipCopyBeforeUpdate`).
 */
export const migrateGuarded = Effect.fn("openDatabase.migrateGuarded")(function* (
  loader: Migrator.Loader = migrations,
) {
  const sql = yield* SqliteClient.SqliteClient;
  const stored = yield* storedMigration;
  const known = yield* knownMigration(loader);
  if (stored !== null && stored > known) {
    return yield* new DatabaseNewer({ storedMigration: stored, knownMigration: known });
  }
  if (stored !== null && stored < known) {
    if (yield* SkipCopyBeforeUpdate) {
      yield* Effect.annotateCurrentSpan("update.withoutCopy", true);
      return yield* SqliteMigrator.run({ loader });
    }
    const backups = yield* AutomaticBackups;
    if (backups.available) {
      const day = DateTime.formatIsoDate(yield* DateTime.nowInCurrentZone);
      yield* backups.writeBeforeUpgrade(day, stored, yield* withoutSecrets(yield* sql.export));
    }
  }
  return yield* SqliteMigrator.run({ loader });
});

export const MigrateGuarded = Layer.effectDiscard(migrateGuarded());
