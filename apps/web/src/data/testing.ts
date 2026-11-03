import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { ForeignKeys, namingTransforms } from "./Database";
import { migrations } from "./migrations";
import { Services } from "./services";

const TestDatabase = Layer.mergeAll(SqliteMigrator.layer({ loader: migrations }), ForeignKeys).pipe(
  Layer.provideMerge(SqliteClient.layer({ filename: ":memory:", ...namingTransforms })),
);

/**
 * The services over a fresh in-memory database, with a `TestClock` (starting
 * at the Unix epoch; move it with `TestClock.setTime`) and a fixed time zone.
 */
export const testLayer = (timeZone = "Europe/Zurich") =>
  Services.pipe(
    Layer.provideMerge(TestDatabase),
    Layer.provideMerge(TestClock.layer()),
    Layer.provideMerge(
      Layer.mergeAll(
        SecureRandom.layerWebCrypto,
        DateTime.layerCurrentZoneNamed(timeZone),
        Reactivity.layer,
      ),
    ),
  );

type TestServices = Layer.Success<ReturnType<typeof testLayer>>;

/** Run `effect` against a fresh test database. */
export const runTest = <A, E>(
  effect: Effect.Effect<A, E, TestServices>,
  options?: { readonly timeZone?: string },
): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(testLayer(options?.timeZone)), Effect.scoped));

/** Set the test clock to a local time in the test's time zone, e.g. "2026-11-02T09:00". */
export const setLocalTime = Effect.fnUntraced(function* (local: string) {
  const zone = yield* DateTime.CurrentTimeZone;
  yield* TestClock.setTime(
    DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: zone, adjustForTimeZone: true })),
  );
});

export { SqlClient };
