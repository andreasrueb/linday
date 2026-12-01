import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Runs a write as one transaction (a savepoint inside another), and as a
 * whole or not at all: inside it `Reactivity` holds every invalidation until
 * the commit, and it cannot be interrupted, so a caller interrupted meanwhile
 * waits for the commit and the invalidations after it instead of rolling back.
 * Effect UI ends a Command with the component that issued it, so this is what
 * keeps a write issued from a popover, a dialog or a page that goes at once.
 * A failed statement dies.
 *
 * Every write of `data/` and the integrations runs through one of these.
 */
export const writeTransaction =
  (sql: SqlClient.SqlClient, reactivity: Reactivity.Reactivity) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql
      .withTransaction(effect)
      .pipe(
        Effect.catchTag("SqlError", Effect.die),
        Effect.provideService(Reactivity.Reactivity, reactivity),
        Effect.uninterruptible,
      );

/**
 * Runs an operation that talks to a remote service and then writes what it
 * did (connect, sync, disconnect) in a fiber of its own and waits for it.
 * Interrupted, only the wait ends: the operation runs on, so what the remote
 * was told is always written down here too. A write alone needs only
 * `writeTransaction`.
 */
export const toTheEnd = <A, E, R>(operation: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.forkDetach(operation, { startImmediately: true }), Fiber.join);
