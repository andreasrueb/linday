import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type { TableName } from "@/data/schema";

/**
 * The stream function of a `Query.StreamService` over one read: it reads when
 * the query is first watched and again after every command that wrote one of
 * `tables` (`Commands` invalidates the tables it wrote once, after commit), so
 * the screen follows the database without polling.
 *
 * Build it inside the Layer, after taking the service the read needs:
 * `Effect.gen(function* () { const reads = yield* Reads; return yield* liveRead(TABLES, (args) => reads.x(args)) })`.
 */
export const liveRead = <Args, A, E = never>(
  tables: ReadonlyArray<TableName>,
  read: (args: Args) => Effect.Effect<A, E>,
): Effect.Effect<(args: Args) => Stream.Stream<A, E>, never, Reactivity.Reactivity> =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    return (args: Args) => reactivity.stream(tables, read(args));
  });

/**
 * `liveRead` for a query a Command patches optimistically (`GetBoard` under
 * `MoveOnBoard`). Once such a Command succeeds the runtime closes the stream
 * and opens it again; the reopened stream takes the read made after the write
 * instead of reading again. A read is taken once, and only while no write to
 * `tables` came after it started; a failed one is never taken. `key` names the
 * args, such as the day of a board.
 */
export const liveReadAcrossPatch = <Args, A, E = never>(
  tables: ReadonlyArray<TableName>,
  key: (args: Args) => string,
  read: (args: Args) => Effect.Effect<A, E>,
): Effect.Effect<(args: Args) => Stream.Stream<A, E>, never, Reactivity.Reactivity | Scope.Scope> =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const scope = yield* Scope.Scope;
    // Counted, not cleared: whichever handler runs first, a read that started
    // before a write never counts as after it.
    let writes = 0;
    const unregister = reactivity.registerUnsafe(tables, () => {
      writes++;
    });
    yield* Scope.addFinalizer(scope, Effect.sync(unregister));
    /** The last read of each key, with the writes counted when it started. */
    const last = new Map<string, { readonly writes: number; readonly result: Deferred.Deferred<A, E> }>();

    const readOnce = (args: Args): Effect.Effect<A, E> =>
      Effect.suspend(() => {
        const k = key(args);
        const known = last.get(k);
        if (known !== undefined && known.writes === writes) {
          last.delete(k);
          return Deferred.await(known.result);
        }
        const result = Deferred.makeUnsafe<A, E>();
        const entry = { writes, result };
        last.set(k, entry);
        // In the Layer's scope: a stream closed mid-read leaves the read to the stream that reopens.
        return read(args).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (exit._tag === "Failure" && last.get(k) === entry) last.delete(k);
            }),
          ),
          Deferred.into(result),
          Effect.forkIn(scope),
          Effect.andThen(Deferred.await(result)),
        );
      });

    return (args: Args) => reactivity.stream(tables, readOnce(args));
  });
