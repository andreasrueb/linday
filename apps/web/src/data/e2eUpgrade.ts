import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A migration only the desktop upgrade test builds in (`VITE_LINDAY_E2E_UPGRADE=1`,
 * apps/desktop/e2e/upgrade.spec.ts), standing in for a next release that
 * rewrites data: a new table with rows enough to grow the database well past
 * the copy it starts from. The app never reads the table.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE e2e_upgrade (id INTEGER PRIMARY KEY, note TEXT NOT NULL)`;
  yield* sql`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO e2e_upgrade (note) SELECT printf('%.400c', 'x') FROM n`;
});
