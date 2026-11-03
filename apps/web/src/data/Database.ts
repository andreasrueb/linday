import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as String from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Columns are snake_case in SQL and camelCase in TypeScript: query results
 * and `sql.insert` / `sql.update` helpers convert between the two.
 */
export const namingTransforms = {
  transformResultNames: String.snakeToCamel,
  transformQueryNames: String.camelToSnake,
} as const;

/** SQLite enforces foreign keys (and with them ON DELETE CASCADE) per connection. */
export const ForeignKeys = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
  }),
);
