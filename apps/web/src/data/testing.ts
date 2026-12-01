import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-wasm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { Commands } from "./Commands";
import { ForeignKeys, namingTransforms } from "./Database";
import { INSTALLED } from "@/integrations/installed";
import { IntegrationHooks, Integrations } from "./integrations";
import { migrations } from "./migrations";
import { Reads } from "./Reads";
import { Admin } from "./Admin";
import { StorageGuard } from "./StorageGuard";

/**
 * A fresh in-memory database on the same SQLite build the browser runs
 * (wa-sqlite), so constraints, JSON functions and query plans match the app.
 */
const TestSql = Layer.effectContext(
  Effect.map(SqliteClient.makeMemory({ ...namingTransforms }), (client) =>
    Context.make(SqliteClient.SqliteClient, client).pipe(Context.add(SqlClient.SqlClient, client)),
  ),
);

const TestDatabase = (loader: Migrator.Loader = migrations) =>
  Layer.mergeAll(SqliteMigrator.layer({ loader }), ForeignKeys).pipe(Layer.provideMerge(TestSql));

/** Run `effect` against an in-memory database without any table, to test migrations. */
export const runUnmigrated = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(ForeignKeys.pipe(Layer.provideMerge(TestSql), Layer.provideMerge(Reactivity.layer))),
      Effect.scoped,
    ),
  );

interface TestOptions {
  readonly timeZone?: string;
  /** Integration hooks, which may read the database; none by default. */
  readonly hooks?: Layer.Layer<IntegrationHooks, never, SqlClient.SqlClient>;
  /** The migrations to start from, for data written under an earlier schema; all by default. */
  readonly migrations?: Migrator.Loader;
}

/**
 * Commands, reads and admin over a migrated database, with a `TestClock` (starting at the
 * Unix epoch; move it with `setLocalTime`) and a fixed time zone.
 */
export const testLayer = (options: TestOptions = {}) =>
  Layer.mergeAll(Commands.layer, Reads.layer, Admin.layer).pipe(
    // The app's integrations, whose tables a reset and an import handle.
    Layer.provideMerge(Layer.mergeAll(options.hooks ?? IntegrationHooks.none, StorageGuard.layer, Integrations.layer(INSTALLED))),
    Layer.provideMerge(TestDatabase(options.migrations)),
    Layer.provideMerge(TestClock.layer()),
    Layer.provideMerge(
      Layer.mergeAll(
        SecureRandom.layerWebCrypto,
        DateTime.layerCurrentZoneNamed(options.timeZone ?? "Europe/Zurich"),
        Reactivity.layer,
      ),
    ),
  );

export type TestServices = Layer.Success<ReturnType<typeof testLayer>>;

/** Run `effect` against a fresh test database. */
export const runTest = <A, E>(effect: Effect.Effect<A, E, TestServices>, options?: TestOptions): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(testLayer(options)), Effect.scoped));

/** Set the test clock to a local time in the test's time zone, e.g. "2026-11-02T09:00". */
export const setLocalTime = Effect.fnUntraced(function* (local: string) {
  const zone = yield* DateTime.CurrentTimeZone;
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: zone, adjustForTimeZone: true })));
});

/**
 * Runs `effect` and returns the SQL statements it ran. Every statement is a
 * client span with its query text; transaction control (BEGIN, COMMIT, ...)
 * has spans of its own without one, so it is not counted.
 */
export const countStatements = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const spans: Tracer.NativeSpan[] = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const result = yield* Effect.withTracer(effect, tracer);
  const statements = spans
    .filter((span) => span.kind === "client")
    .flatMap((span) => {
      const query = span.attributes.get("db.query.text");
      return typeof query === "string" ? [query] : [];
    });
  return { result, statements };
});
