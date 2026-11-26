import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The overtime balance, and Everhour's total of each day it was read for.
 * Existing tables do not change. The balance starts empty: nothing is counted
 * until the user says where it starts.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // At most one row: the first day counted and the balance before it.
  yield* sql`
    CREATE TABLE balance_start (
      id              INTEGER PRIMARY KEY CHECK (id = 1),
      first_day       TEXT NOT NULL,
      opening_minutes INTEGER NOT NULL CHECK (opening_minutes BETWEEN -600000 AND 600000),
      note            TEXT
    ) STRICT`;

  // Changes to the balance that are not tracked time (payouts, caps), each with its reason.
  yield* sql`
    CREATE TABLE balance_corrections (
      id      TEXT PRIMARY KEY,
      day     TEXT NOT NULL,
      minutes INTEGER NOT NULL CHECK (minutes != 0 AND minutes BETWEEN -600000 AND 600000),
      note    TEXT NOT NULL
    ) STRICT, WITHOUT ROWID`;

  // Working days without time that the user said are right, so they are no longer pointed out.
  yield* sql`CREATE TABLE balance_checked_days (day TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`;

  // Everhour's total of a day, for every day it was read for, 0 included: a
  // day without a row was never read, a day with 0 had no time there.
  yield* sql`
    CREATE TABLE everhour_days (
      day     TEXT PRIMARY KEY,
      seconds INTEGER NOT NULL CHECK (seconds >= 0)
    ) STRICT, WITHOUT ROWID`;

  // The days pulled so far: every day from the first to the last with a record.
  // The rolling pull reads every day of its range, so a day between them
  // without records had none.
  yield* sql`
    WITH RECURSIVE
      bounds AS (SELECT MIN(day) AS first, MAX(day) AS last FROM everhour_records),
      days(day) AS (
        SELECT first FROM bounds WHERE first IS NOT NULL
        UNION ALL
        SELECT date(day, '+1 day') FROM days, bounds WHERE day < bounds.last)
    INSERT INTO everhour_days (day, seconds)
    SELECT days.day, COALESCE((SELECT SUM(r.seconds) FROM everhour_records r WHERE r.day = days.day), 0)
    FROM days`;
});
