import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

/*
 * Queries are built once per service with `SqlSchema`, which compiles their
 * schemas once. A failed query or a row that does not match its schema is a
 * bug rather than an expected error, so both die. Rows decode straight into
 * the domain schemas of `@linday/shared`: columns are the snake_case
 * names of their fields.
 */

interface QueryOptions<Req extends Schema.Constraint, Res extends Schema.Constraint, R> {
  readonly Request: Req;
  readonly Result: Res;
  readonly execute: (request: Req["Encoded"]) => Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError, R>;
}

/** A query returning every matching row. */
export const findAll = <Req extends Schema.Constraint, Res extends Schema.Constraint, R>(
  options: QueryOptions<Req, Res, R>,
) => {
  const query = SqlSchema.findAll(options);
  return (request: Req["Type"]) => Effect.orDie(query(request));
};

/** A query returning the first matching row, if any. */
export const findOne = <Req extends Schema.Constraint, Res extends Schema.Constraint, R>(
  options: QueryOptions<Req, Res, R>,
) => {
  const query = SqlSchema.findOneOption(options);
  return (request: Req["Type"]) => Effect.orDie(query(request));
};

/** Run a statement whose result is not needed; failures die. */
export const run = <A, R>(statement: Effect.Effect<A, SqlError.SqlError, R>): Effect.Effect<void, never, R> =>
  statement.pipe(Effect.asVoid, Effect.orDie);
