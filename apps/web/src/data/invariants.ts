import { dayOf, nextMidnight } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/*
 * Rules across rows that the schema cannot express and the command executor
 * keeps. Tests run this after every command; a backup import must pass it.
 */

const queries = {
  "interval entries overlap": `
    SELECT a.id || ' / ' || b.id AS what FROM time_entries a
    JOIN time_entries b ON a.id < b.id
      AND a.started_at_ms < b.ended_at_ms AND b.started_at_ms < a.ended_at_ms`,
  "the running segment overlaps an entry": `
    SELECT e.id AS what FROM tasks t JOIN time_entries e ON e.ended_at_ms > t.running_since_ms
    WHERE t.running_since_ms IS NOT NULL`,
  "an entry's day has no row for its task": `
    SELECT e.id AS what FROM time_entries e
    WHERE NOT EXISTS (SELECT 1 FROM task_days d WHERE d.task_id = e.task_id AND d.day = e.day)`,
  "a done task has no row on its done day": `
    SELECT t.id AS what FROM tasks t
    WHERE t.status = 'done'
      AND NOT EXISTS (SELECT 1 FROM task_days d WHERE d.task_id = t.id AND d.day = t.done_day)`,
  "a done task is planned after it was done": `
    SELECT d.task_id || ' ' || d.day AS what FROM task_days d JOIN tasks t ON t.id = d.task_id
    WHERE t.status = 'done' AND d.day > t.done_day AND d.kind IN ('planned', 'carried')`,
  "a status does not match the last transition": `
    SELECT t.id AS what FROM tasks t
    WHERE t.status != COALESCE(
      (SELECT tt.to_status FROM task_transitions tt WHERE tt.task_id = t.id ORDER BY tt.seq DESC LIMIT 1),
      'ready')`,
} as const;

/** Every broken rule, as `"rule: offending rows"`; empty when the data is consistent. */
export const findViolations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* DateTime.CurrentTimeZone;
  const violations: string[] = [];
  for (const [rule, query] of Object.entries(queries)) {
    const rows = yield* sql.unsafe<{ what: string }>(query);
    if (rows.length > 0) violations.push(`${rule}: ${rows.map((row) => row.what).join(", ")}`);
  }

  // Day arithmetic needs the time zone, so these run in TypeScript.
  const intervals = yield* sql<{ id: string; day: string; startedAtMs: number; endedAtMs: number }>`
    SELECT id, day, started_at_ms, ended_at_ms FROM time_entries WHERE started_at_ms IS NOT NULL`;
  const misdated = intervals.filter(
    (e) => dayOf(e.startedAtMs, zone) !== e.day || e.endedAtMs > nextMidnight(e.startedAtMs, zone),
  );
  if (misdated.length > 0) {
    violations.push(`an interval is not within its local day: ${misdated.map((e) => e.id).join(", ")}`);
  }
  const running = yield* sql<{ id: string; runningSinceMs: number }>`
    SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`;
  for (const task of running) {
    const day = dayOf(task.runningSinceMs, zone);
    const rows = yield* sql`SELECT 1 FROM task_days WHERE task_id = ${task.id} AND day = ${day}`;
    if (rows.length === 0) violations.push(`the running task has no row on its start day: ${task.id}`);
  }
  return violations;
}).pipe(Effect.orDie);
