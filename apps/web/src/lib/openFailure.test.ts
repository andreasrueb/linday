import { expect, test } from "bun:test";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { BackupFailed } from "@/data/backups";
import { DatabaseFileUnreadable, DatabaseNewer, DatabaseUnavailable } from "@/data/errors";
import { openFailureOf } from "./openFailure";

/** The failure of `effect`, run on a fresh in-memory database, told apart as the load failure screen does. */
const kindOf = <A, E>(effect: Effect.Effect<A, E, SqliteClient.SqliteClient | SqlClient.SqlClient>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* SqliteClient.makeMemory({});
      const exit = yield* Effect.exit(
        effect.pipe(Effect.provideService(SqliteClient.SqliteClient, client), Effect.provideService(SqlClient.SqlClient, client)),
      );
      return Exit.isFailure(exit) ? openFailureOf(exit.cause) : "opened";
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );

test("each failure to open is told apart from the error it comes with", async () => {
  const kinds = await Promise.all([
    // The worker's report while another tab or window holds the files, and for any other storage failure.
    kindOf(Effect.fail(new DatabaseUnavailable({ name: "NoModificationAllowedError", message: "held elsewhere" }))),
    kindOf(Effect.fail(new DatabaseUnavailable({ name: "SecurityError", message: "storage denied" }))),
    kindOf(Effect.fail(new DatabaseNewer({ storedMigration: 11, knownMigration: 10 }))),
    kindOf(Effect.fail(new BackupFailed({ message: "disk full" }))),
    // A migration that fails.
    kindOf(
      SqliteMigrator.run({
        loader: Migrator.fromRecord({
          "0001_broken": Effect.gen(function* () {
            yield* (yield* SqlClient.SqlClient)`CREATE TABLE broken (`;
          }),
        }),
      }),
    ),
    // A file that is not a database, as a damaged one reads.
    kindOf(
      Effect.gen(function* () {
        const client = yield* SqliteClient.SqliteClient;
        yield* client.import(new TextEncoder().encode("this is no SQLite file, only text that fills a page ".repeat(100)));
        yield* client`SELECT * FROM sqlite_master`;
      }),
    ),
    // The data, read for the copy before an update, is damaged.
    kindOf(
      Effect.fail(
        new DatabaseFileUnreadable({ reason: "Damaged", detail: "Tree 3 page 3: btreeInitPage() returns error code 11" }),
      ),
    ),
    // Any other statement that fails, and a defect.
    kindOf(
      Effect.gen(function* () {
        yield* (yield* SqlClient.SqlClient)`SELECT * FROM missing_table`;
      }),
    ),
    kindOf(Effect.die(new Error("disk I/O error"))),
  ]);
  expect(kinds).toEqual(["elsewhere", "storage", "newer", "backup", "migration", "corrupt", "corrupt", "unknown", "unknown"]);
});
