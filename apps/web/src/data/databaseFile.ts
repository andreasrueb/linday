import { SqliteClient } from "@effect/sql-sqlite-wasm";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { Admin, type Snapshot } from "./Admin";
import { AutomaticBackups } from "./backups";
import { namingTransforms } from "./Database";
import { openImage } from "./databaseImage";
import { detailOf, SnapshotInvalid } from "./errors";
import { Integrations } from "./integrations";
import { migrations } from "./migrations";
import { migrateGuarded, storedMigration } from "./openDatabase";
import { StorageGuard } from "./StorageGuard";

/** Why a database file cannot be restored, each with its own sentence. */
type Refusal = "NotLinday" | "Damaged" | "Newer" | "UpgradeFailed";

const REFUSALS: Record<Refusal, string> = {
  NotLinday: "This file is not a Linday database that can be read.",
  Damaged: "This Linday database file is damaged and cannot be read.",
  Newer: "This database file was written by a newer version of Linday.",
  UpgradeFailed: "This Linday database could not be updated for this version of Linday. Please report the problem.",
};

class Refused extends Data.TaggedError("Refused")<{ readonly refusal: Refusal; readonly detail: string }> {}

/**
 * Reads a database file (the desktop app's copy from before an update, in its
 * `backups` folder) as a backup: the file is opened in memory (as a copy that
 * may grow, `openImage`), brought to this release's schema by the same
 * migrations the app runs (`loader`), and exported as the manual export would.
 * The result goes through the usual import, with its dry run and typed
 * confirmation. The file itself is never changed.
 *
 * A refusal says which of `REFUSALS` applies, with what went wrong as a
 * second line ("Details: ...") for a bug report; both are also on the span.
 */
export const snapshotFromDatabaseFile = Effect.fn("snapshotFromDatabaseFile")(function* (
  bytes: Uint8Array,
  loader: Migrator.Loader = migrations,
) {
  const zone = yield* DateTime.CurrentTimeZone;
  const refuse = (refusal: Refusal) => (error: unknown) => new Refused({ refusal, detail: detailOf(error) });
  const read = Effect.gen(function* () {
    const client = yield* openImage(bytes, { config: { ...namingTransforms } }).pipe(
      Effect.mapError(
        (error) => new Refused({ refusal: error.reason === "NotSqlite" ? "NotLinday" : "Damaged", detail: error.detail }),
      ),
    );
    const services = Context.make(SqliteClient.SqliteClient, client).pipe(Context.add(SqlClient.SqlClient, client));
    const stored = yield* storedMigration.pipe(Effect.provide(services), Effect.mapError(refuse("Damaged")));
    if (stored === null) return yield* new Refused({ refusal: "NotLinday", detail: "no migrations table" });
    yield* migrateGuarded(loader).pipe(
      Effect.provide(services),
      Effect.catchTag("DatabaseNewer", (error) =>
        Effect.fail(
          new Refused({
            refusal: "Newer",
            detail: `migration ${error.storedMigration}, this version knows ${error.knownMigration}`,
          }),
        ),
      ),
      Effect.catchIf(
        (error) => !(error instanceof Refused),
        (error) => Effect.fail(refuse("UpgradeFailed")(error)),
      ),
    );
    // Fresh: the app's own Admin, over the opened database, must not be reused.
    // Export reads the account-scoped backup fields without running integration hooks.
    const admin = yield* Admin.pipe(
      Effect.provide(Layer.fresh(Admin.layer.pipe(Layer.provide(Layer.mergeAll(StorageGuard.layer, Integrations.none))))),
      Effect.provide(services),
    );
    return yield* admin.exportSnapshot.pipe(Effect.mapError(refuse("UpgradeFailed")));
  });
  return yield* read.pipe(
    Effect.provide(Layer.mergeAll(Reactivity.layer, AutomaticBackups.none)),
    Effect.provideService(DateTime.CurrentTimeZone, zone),
    Effect.scoped,
    Effect.catchCause((cause): Effect.Effect<Snapshot, SnapshotInvalid> => {
      const error = Cause.squash(cause);
      const { refusal, detail } =
        error instanceof Refused ? error : { refusal: "UpgradeFailed" as const, detail: detailOf(error) };
      return Effect.annotateCurrentSpan({ "restore.refusal": refusal, "restore.detail": detail }).pipe(
        Effect.andThen(
          Effect.fail(
            new SnapshotInvalid({
              issues: refusal === "Newer" ? [REFUSALS[refusal]] : [REFUSALS[refusal], `Details: ${detail}`],
            }),
          ),
        ),
      );
    }),
  );
});
