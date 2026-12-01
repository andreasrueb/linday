import { expect, test } from "bun:test";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Admin, type Snapshot } from "./Admin";
import { AutomaticBackups, BackupFailed } from "./backups";
import { namingTransforms } from "./Database";
import { snapshotFromDatabaseFile } from "./databaseFile";
import { Integrations } from "./integrations";
import { migrations } from "./migrations";
import m0001 from "./migrations/0001_schema";
import m0002 from "./migrations/0002_integrations";
import m0003 from "./migrations/0003_everhour";
import m0004 from "./migrations/0004_work_schedule";
import m0005 from "./migrations/0005_schedule_times";
import m0006 from "./migrations/0006_schedule_full_time";
import m0007 from "./migrations/0007_time_off";
import m0008 from "./migrations/0008_balance";
import m0009 from "./migrations/0009_everhour_retry";
import { type LaunchStorage, requestUpdateWithoutCopy, skipCopyFromRequest } from "./launchRequest";
import { migrateGuarded, storedMigration } from "./openDatabase";
import { StorageGuard } from "./StorageGuard";
import { runTest } from "./testing";

const MS = 1_793_000_000_000; // 2026-10-26, 08:33 in Zurich

/** The previous release's migrations: up to 0009, before booked tasks. */
const upTo0009 = Migrator.fromRecord({
  "0001_schema": m0001,
  "0002_integrations": m0002,
  "0003_everhour": m0003,
  "0004_work_schedule": m0004,
  "0005_schedule_times": m0005,
  "0006_schedule_full_time": m0006,
  "0007_time_off": m0007,
  "0008_balance": m0008,
  "0009_everhour_retry": m0009,
});

/** The ids of this release's migrations: the tests hold for whatever the latest is. */
const IDS = (await Effect.runPromise(migrations)).map(([id]) => id);
const LATEST = Math.max(...IDS);

/** A release after this one, with one more migration. */
const withNewer = Effect.map(migrations, (all) => [
  ...all,
  [
    all.length + 1,
    "newer",
    Effect.succeed(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE from_the_future (id TEXT PRIMARY KEY)`;
      }),
    ),
  ] as const,
]);

/**
 * A release after this one whose migrations rewrite the data: a new table
 * filled with rows, two added columns and an update. The database grows well
 * past the size of the copy it starts from.
 */
const withLater = Effect.map(migrations, (all) => [
  ...all,
  [
    LATEST + 1,
    "later_notes",
    Effect.succeed(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE later_notes (id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, note TEXT NOT NULL)`;
        yield* sql`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
      INSERT INTO later_notes (task_id, note) SELECT tasks.id, printf('%.400c', 'x') FROM tasks, n`;
      }),
    ),
  ] as const,
  [
    LATEST + 2,
    "later_columns",
    Effect.succeed(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`ALTER TABLE tasks ADD COLUMN later_flag INTEGER NOT NULL DEFAULT 0`;
        yield* sql`ALTER TABLE time_entries ADD COLUMN later_note TEXT`;
        yield* sql`UPDATE time_entries SET later_note = 'moved'`;
      }),
    ),
  ] as const,
]);

/** What a fake desktop app was asked to save before an update, and whether it fails. */
const fakeBackups = (saved: Ref.Ref<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>, fails = false) =>
  Layer.succeed(
    AutomaticBackups,
    AutomaticBackups.of({
      available: true,
      status: Effect.succeed(null),
      writeDaily: Effect.fn("fake.writeDaily")(function* () {
        return true;
      }),
      writeBeforeUpgrade: Effect.fn("fake.writeBeforeUpgrade")(function* (day: string, fromMigration: number, bytes: Uint8Array) {
        if (fails) return yield* new BackupFailed({ message: "disk full" });
        yield* Ref.update(saved, (all) => [...all, { day, fromMigration, bytes }]);
      }),
      showFolder: Effect.fn("fake.showFolder")(function* () {}),
    }),
  );

/** A fresh in-memory database, as the app's worker opens one. */
const memoryDatabase = Effect.map(SqliteClient.makeMemory({ ...namingTransforms }), (client) =>
  Context.make(SqliteClient.SqliteClient, client).pipe(Context.add(SqlClient.SqlClient, client)),
);

const run = <A, E>(
  effect: Effect.Effect<A, E, Reactivity.Reactivity | DateTime.CurrentTimeZone | import("effect/Scope").Scope>,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Layer.mergeAll(Reactivity.layer, DateTime.layerCurrentZoneNamed("Europe/Zurich"), TestClock.layer())),
      Effect.scoped,
    ),
  );

/** A user's data at 0009: a task with tracked time. */
const seedAt0009 = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* SqliteMigrator.run({ loader: upTo0009 });
  yield* sql`INSERT INTO tasks ${sql.insert({ id: "a", title: "Kept across the update", position: 1000, status: "started", createdAtMs: MS, updatedAtMs: MS })}`;
  yield* sql`INSERT INTO task_days ${sql.insert({ taskId: "a", day: "2026-10-26", kind: "worked", position: 1000, createdAtMs: MS })}`;
  yield* sql`INSERT INTO time_entries ${sql.insert({ id: "e1", taskId: "a", day: "2026-10-26", startedAtMs: MS, endedAtMs: MS + 1_800_000, durationMs: 1_800_000, source: "timer" })}`;
  yield* sql`INSERT INTO task_transitions ${sql.insert({ taskId: "a", fromStatus: "ready", toStatus: "started", atMs: MS, day: "2026-10-26" })}`;
  // A connected integration, with its key.
  yield* sql`INSERT INTO integration_connections ${sql.insert({ integrationId: "linear", settings: "{}" })}`;
  yield* sql`INSERT INTO integration_secrets ${sql.insert({ integrationId: "linear", scheme: "plain", secret: "lin_api_secret" })}`;
});

test("a database written by a newer release is refused before any write, also when it holds no data", async () => {
  const outcomes = await run(
    Effect.forEach([false, true], (withData) =>
      Effect.gen(function* () {
        const services = yield* memoryDatabase;
        return yield* Effect.gen(function* () {
          const client = yield* SqliteClient.SqliteClient;
          yield* SqliteMigrator.run({ loader: withNewer });
          if (withData) yield* (yield* SqlClient.SqlClient)`INSERT INTO from_the_future (id) VALUES ('x')`;
          const before = yield* client.export;
          const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
          const error = yield* Effect.flip(migrateGuarded().pipe(Effect.provide(fakeBackups(saved))));
          const after = yield* client.export;
          return { error, unchanged: Buffer.from(before).equals(Buffer.from(after)), saved: (yield* Ref.get(saved)).length };
        }).pipe(Effect.provide(services));
      }),
    ),
  );
  const refused = {
    error: { _tag: "DatabaseNewer", storedMigration: LATEST + 1, knownMigration: LATEST },
    unchanged: true,
    saved: 0,
  };
  expect(outcomes.map(({ error, unchanged, saved }) => ({ error: { ...error }, unchanged, saved }))).toEqual([refused, refused]);
});

/** The app's Admin over the database in `services`, as `snapshotFromDatabaseFile` builds it. */
const adminOver = Admin.pipe(
  Effect.provide(Layer.fresh(Admin.layer.pipe(Layer.provide(Layer.mergeAll(StorageGuard.layer, Integrations.none))))),
);

/** A snapshot without the moment it was taken, to compare data. */
const dataOf = ({ exportedAtMs: _, ...data }: Snapshot) => data;

test("before an update the data is saved as it was, sound and without secrets, and restores on a later release", async () => {
  const result = await run(
    Effect.gen(function* () {
      const services = yield* memoryDatabase;
      const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
      yield* TestClock.setTime(MS + 86_400_000);
      const migrated = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* seedAt0009;
        const ran = yield* migrateGuarded().pipe(Effect.provide(fakeBackups(saved)));
        const before = yield* (yield* adminOver).exportSnapshot;
        // After the update the data changes (here: lost, as a broken migration could lose it).
        yield* sql`DELETE FROM tasks`;
        return { ran: ran.map(([id]) => id), latest: yield* storedMigration, before };
      }).pipe(Effect.provide(services));
      const [copy] = yield* Ref.get(saved);

      // The copy is the database as it was: at 0009, with the task, sound.
      const reopened = yield* memoryDatabase;
      const asSaved = yield* Effect.gen(function* () {
        yield* (yield* SqliteClient.SqliteClient).import(copy!.bytes.slice());
        const sql = yield* SqlClient.SqlClient;
        return {
          integrity: yield* sql`PRAGMA integrity_check`,
          latest: yield* storedMigration,
          titles: yield* sql`SELECT title FROM tasks`,
          entries: yield* sql`SELECT id FROM time_entries`,
          connections: yield* sql`SELECT integration_id FROM integration_connections`,
          secrets: yield* sql`SELECT * FROM integration_secrets`,
        };
      }).pipe(Effect.provide(reopened));

      return { migrated, copy: { day: copy!.day, fromMigration: copy!.fromMigration }, asSaved, bytes: copy!.bytes };
    }),
  );
  expect({ ran: result.migrated.ran, latest: result.migrated.latest, copy: result.copy, asSaved: result.asSaved }).toEqual({
    ran: IDS.filter((id) => id > 9),
    latest: LATEST,
    copy: { day: "2026-10-27", fromMigration: 9 },
    asSaved: {
      integrity: [{ integrityCheck: "ok" }],
      latest: 9,
      titles: [{ title: "Kept across the update" }],
      entries: [{ id: "e1" }],
      connections: [{ integrationId: "linear" }],
      // Without the integration's key: no backup holds a secret, not even in the file's free space.
      secrets: [],
    },
  });
  expect(Buffer.from(result.bytes).includes("lin_api_secret")).toBe(false);

  // Restoring it in Settings on a later release, whose migrations grow the
  // data: read as a backup, then imported with the usual checks.
  const restored = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const snapshot = yield* snapshotFromDatabaseFile(result.bytes, withLater);
      yield* admin.importSnapshot(snapshot, { dryRun: false });
      return dataOf(yield* admin.exportSnapshot);
    }),
  );
  expect(restored).toEqual(dataOf(result.migrated.before));
  expect(restored.tasks.map((t) => t.title)).toEqual(["Kept across the update"]);

  // And every database opened afterwards still opens.
  const later = await runTest(Effect.as(Admin, "opened"));
  expect(later).toBe("opened");
});

test("when the copy before an update cannot be saved, or the data is found damaged, nothing is migrated", async () => {
  const result = await run(
    Effect.gen(function* () {
      const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
      const diskFull = yield* Effect.gen(function* () {
        yield* seedAt0009;
        const error = yield* Effect.flip(migrateGuarded().pipe(Effect.provide(fakeBackups(saved, true))));
        return { error: error._tag, latest: yield* storedMigration };
      }).pipe(Effect.provide(yield* memoryDatabase));

      // The same data at 0009 with the tasks table's root page overwritten.
      const file = yield* Effect.gen(function* () {
        yield* seedAt0009;
        const [tasks] = yield* (yield* SqlClient.SqlClient)<{
          rootpage: number;
        }>`SELECT rootpage FROM sqlite_master WHERE name = 'tasks'`;
        const bytes = yield* (yield* SqliteClient.SqliteClient).export;
        const pageSize = new DataView(bytes.buffer).getUint16(16);
        bytes.fill(0xff, (tasks!.rootpage - 1) * pageSize, tasks!.rootpage * pageSize);
        return bytes;
      }).pipe(Effect.provide(yield* memoryDatabase));
      const damaged = yield* Effect.gen(function* () {
        yield* (yield* SqliteClient.SqliteClient).import(file);
        const error = yield* Effect.flip(migrateGuarded().pipe(Effect.provide(fakeBackups(saved))));
        return { error: error._tag, latest: yield* storedMigration };
      }).pipe(Effect.provide(yield* memoryDatabase));
      return { diskFull, damaged, saved: (yield* Ref.get(saved)).length };
    }),
  );
  expect(result).toEqual({
    diskFull: { error: "BackupFailed", latest: 9 },
    damaged: { error: "DatabaseFileUnreadable", latest: 9 },
    saved: 0,
  });
});

/** A page's session storage as a reload keeps it. */
const pageStorage = (): LaunchStorage => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

test("asked to, one launch updates without the copy and keeps the data; the next launch saves a copy again", async () => {
  const result = await run(
    Effect.gen(function* () {
      const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
      const storage = pageStorage();
      /** A launch on data at 0009 whose copy cannot be saved. */
      const launch = Effect.gen(function* () {
        yield* seedAt0009;
        const outcome = yield* migrateGuarded().pipe(
          Effect.provide(Layer.merge(fakeBackups(saved, true), skipCopyFromRequest(storage))),
          Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "migrated" }),
        );
        const sql = yield* SqlClient.SqlClient;
        return {
          outcome,
          latest: yield* storedMigration,
          titles: yield* sql`SELECT title FROM tasks`,
          entries: yield* sql`SELECT id, duration_ms FROM time_entries`,
        };
      });

      const refused = yield* launch.pipe(Effect.provide(yield* memoryDatabase));
      requestUpdateWithoutCopy(storage);
      const withoutCopy = yield* launch.pipe(Effect.provide(yield* memoryDatabase));
      // The update after it, e.g. the next release: asked nothing, it refuses again.
      const next = yield* launch.pipe(Effect.provide(yield* memoryDatabase));
      return { refused, withoutCopy, next, saved: (yield* Ref.get(saved)).length };
    }),
  );
  const data = { titles: [{ title: "Kept across the update" }], entries: [{ id: "e1", durationMs: 1_800_000 }] };
  expect(result).toEqual({
    refused: { outcome: "BackupFailed", latest: 9, ...data },
    withoutCopy: { outcome: "migrated", latest: LATEST, ...data },
    next: { outcome: "BackupFailed", latest: 9, ...data },
    saved: 0,
  });
});

test("asked to update without a copy, data from a newer release is still refused before any write", async () => {
  const result = await run(
    Effect.gen(function* () {
      const storage = pageStorage();
      requestUpdateWithoutCopy(storage);
      const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
      return yield* Effect.gen(function* () {
        yield* SqliteMigrator.run({ loader: withNewer });
        const error = yield* Effect.flip(
          migrateGuarded().pipe(Effect.provide(Layer.merge(fakeBackups(saved, true), skipCopyFromRequest(storage)))),
        );
        return { error: error._tag, latest: yield* storedMigration };
      }).pipe(Effect.provide(yield* memoryDatabase));
    }),
  );
  expect(result).toEqual({ error: "DatabaseNewer", latest: LATEST + 1 });
});

test("a new database and an up-to-date one open without a copy", async () => {
  const result = await run(
    Effect.gen(function* () {
      const services = yield* memoryDatabase;
      const saved = yield* Ref.make<ReadonlyArray<{ day: string; fromMigration: number; bytes: Uint8Array }>>([]);
      return yield* Effect.gen(function* () {
        const first = yield* migrateGuarded().pipe(Effect.provide(fakeBackups(saved)));
        const again = yield* migrateGuarded().pipe(Effect.provide(fakeBackups(saved)));
        return { first: first.length, again: again.length, saved: (yield* Ref.get(saved)).length };
      }).pipe(Effect.provide(services));
    }),
  );
  expect(result).toEqual({ first: IDS.length, again: 0, saved: 0 });
});

/** A database at this release's schema with the seeded task, as a file. */
const currentFile = Effect.gen(function* () {
  const services = yield* memoryDatabase;
  return yield* Effect.gen(function* () {
    yield* seedAt0009;
    yield* SqliteMigrator.run({ loader: migrations });
    return yield* (yield* SqliteClient.SqliteClient).export;
  }).pipe(Effect.provide(services));
});

test("a database file that cannot be restored says why: not Linday's, damaged, newer, or not updatable", async () => {
  const files = await run(
    Effect.gen(function* () {
      const newer = yield* Effect.gen(function* () {
        yield* SqliteMigrator.run({ loader: withNewer });
        return yield* (yield* SqliteClient.SqliteClient).export;
      }).pipe(Effect.provide(yield* memoryDatabase));
      const otherApp = yield* Effect.gen(function* () {
        yield* (yield* SqlClient.SqlClient)`CREATE TABLE notes (id TEXT PRIMARY KEY)`;
        return yield* (yield* SqliteClient.SqliteClient).export;
      }).pipe(Effect.provide(yield* memoryDatabase));
      const current = yield* currentFile;
      // The tasks table's root page, overwritten: the header is fine, the data is not.
      const damaged = current.slice();
      const pageSize = new DataView(damaged.buffer).getUint16(16);
      const [tasks] = yield* Effect.gen(function* () {
        yield* (yield* SqliteClient.SqliteClient).import(current.slice());
        return yield* (yield* SqlClient.SqlClient)<{ rootpage: number }>`SELECT rootpage FROM sqlite_master WHERE name = 'tasks'`;
      }).pipe(Effect.provide(yield* memoryDatabase));
      damaged.fill(0xff, (tasks!.rootpage - 1) * pageSize, tasks!.rootpage * pageSize);
      return { newer, otherApp, current, damaged };
    }),
  );
  const failing = Effect.map(migrations, (all) => [
    ...all,
    [
      LATEST + 1,
      "broken",
      Effect.succeed(
        Effect.gen(function* () {
          yield* (yield* SqlClient.SqlClient)`UPDATE no_such_table SET x = 1`;
        }),
      ),
    ] as const,
  ]);
  const issues = await runTest(
    Effect.gen(function* () {
      const refused = (bytes: Uint8Array, loader?: Migrator.Loader) =>
        Effect.map(Effect.flip(snapshotFromDatabaseFile(bytes, loader)), (error) => error.issues);
      return {
        notSqlite: yield* refused(new TextEncoder().encode('{"version":1}')),
        otherApp: yield* refused(files.otherApp),
        damaged: yield* refused(files.damaged),
        cutShort: yield* refused(files.current.slice(0, files.current.length - 4096)),
        newer: yield* refused(files.newer),
        notUpdatable: yield* refused(files.current, failing),
      };
    }),
  );
  expect({
    ...issues,
    damaged: [issues.damaged[0], issues.damaged[1]?.startsWith("Details: ")],
    notUpdatable: [issues.notUpdatable[0], issues.notUpdatable[1]?.includes("no such table: no_such_table")],
  }).toEqual({
    notSqlite: ["This file is not a Linday database that can be read.", "Details: no SQLite header"],
    otherApp: ["This file is not a Linday database that can be read.", "Details: no migrations table"],
    damaged: ["This Linday database file is damaged and cannot be read.", true],
    cutShort: [
      "This Linday database file is damaged and cannot be read.",
      `Details: ${files.current.length / 4096} pages of 4096 bytes in ${files.current.length - 4096} bytes`,
    ],
    newer: ["This database file was written by a newer version of Linday."],
    notUpdatable: ["This Linday database could not be updated for this version of Linday. Please report the problem.", true],
  });
});
