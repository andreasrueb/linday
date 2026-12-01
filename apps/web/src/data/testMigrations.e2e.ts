import * as Effect from "effect/Effect";
import type * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Replaces testMigrations.ts only in the build for the desktop upgrade test
 * (`VITE_LINDAY_E2E_UPGRADE=1`, vite.config.ts; apps/desktop/e2e/upgrade.spec.ts):
 * a migration after every shipped one, standing in for a next release that
 * rewrites data: a new table with rows enough to grow the database well past
 * the copy it starts from. The app never reads the table. A normal build
 * contains none of this file (`bun run package` checks for it).
 */
const e2eUpgrade = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE e2e_upgrade (id INTEGER PRIMARY KEY, note TEXT NOT NULL)`;
  yield* sql`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO e2e_upgrade (note) SELECT printf('%.400c', 'x') FROM n`;
});

export const testMigrations: ReadonlyArray<Migrator.ResolvedMigration> = [[9999, "e2e_upgrade", Effect.succeed(e2eUpgrade)]];
