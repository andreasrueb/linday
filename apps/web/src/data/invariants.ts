import { dayOf, nextMidnight, startOfDay } from "@linday/shared";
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

/** The UTC offsets in use somewhere on Earth, and the longest local day (a daylight-saving change adds an hour). */
const EARLIEST_OFFSET_MS = -12 * 3_600_000;
const LATEST_OFFSET_MS = 14 * 3_600_000;
const LONGEST_DAY_MS = 25 * 3_600_000;
const UTC = DateTime.zoneMakeOffset(0);

/**
 * Whether an interval can lie within the local day `day` in some time zone:
 * there is a UTC offset in use on Earth at which `day` starts at or before its
 * start, and that day (at most 25 hours long) has not ended by its end. A
 * backup does not say which zone each entry was tracked in (the user may have
 * travelled or moved), so this is what can be checked without one.
 */
export const fitsSomeLocalDay = (day: string, startedAtMs: number, endedAtMs: number): boolean => {
  // The day starts at `utcMidnight - offset`; find the offsets that keep the start inside it and the end before its end.
  const utcMidnight = startOfDay(day, UTC);
  const lowest = Math.max(EARLIEST_OFFSET_MS, utcMidnight - startedAtMs);
  const highest = Math.min(LATEST_OFFSET_MS, utcMidnight + LONGEST_DAY_MS - endedAtMs);
  return endedAtMs >= startedAtMs && lowest <= highest && utcMidnight - lowest + 86_400_000 > startedAtMs;
};

/** Whether an interval lies within its local day in `zone`, as the app writes it. */
const fitsLocalDay = (day: string, startedAtMs: number, endedAtMs: number, zone: DateTime.TimeZone): boolean =>
  dayOf(startedAtMs, zone) === day && endedAtMs <= nextMidnight(startedAtMs, zone);

/**
 * The days a running timer started at `ms` can be on in some time zone (the
 * local dates of `ms` at every offset in use).
 */
const daysInSomeZone = (ms: number): ReadonlyArray<string> => [
  ...new Set([dayOf(ms + EARLIEST_OFFSET_MS, UTC), dayOf(ms, UTC), dayOf(ms + LATEST_OFFSET_MS, UTC)]),
];

const checkRows = Effect.fnUntraced(function* (anyZone: boolean) {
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
    (e) =>
      !fitsLocalDay(e.day, e.startedAtMs, e.endedAtMs, zone) &&
      !(anyZone && fitsSomeLocalDay(e.day, e.startedAtMs, e.endedAtMs)),
  );
  if (misdated.length > 0) {
    violations.push(`an interval is not within its local day: ${misdated.map((e) => e.id).join(", ")}`);
  }
  const running = yield* sql<{ id: string; runningSinceMs: number }>`
    SELECT id, running_since_ms FROM tasks WHERE running_since_ms IS NOT NULL`;
  for (const task of running) {
    const days = anyZone ? daysInSomeZone(task.runningSinceMs) : [dayOf(task.runningSinceMs, zone)];
    const rows = yield* sql`SELECT 1 FROM task_days WHERE task_id = ${task.id} AND day IN ${sql.in(days)}`;
    if (rows.length === 0) violations.push(`the running task has no row on its start day: ${task.id}`);
  }
  return violations;
}, Effect.orDie);

/**
 * Every broken rule, as `"rule: offending rows"`; empty when the data is
 * consistent. Days are checked in the current time zone, where the app writes.
 */
export const findViolations = checkRows(false);

/**
 * The rules a backup must pass. Its entries may have been tracked in other
 * time zones (a journey, a move, a restore on another machine), so a day is
 * also accepted when it is the entry's local day in some zone
 * (`fitsSomeLocalDay`); an interval longer than a day, or far from its day,
 * is still refused.
 */
export const findBackupViolations = checkRows(true);
