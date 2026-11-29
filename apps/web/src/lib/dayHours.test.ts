import { expect, test } from "bun:test";
import { pausedMs, type TimeEntry } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import { workSpans } from "./dayHours";

const MIN = 60_000;
const NINE = Date.UTC(2026, 10, 27, 9);
const UTC = DateTime.zoneMakeOffset(0);

const entry = (id: string, startedAtMs: number | null, endedAtMs: number | null, durationMs: number): TimeEntry => ({
  id,
  taskId: "t",
  day: "2026-11-27",
  startedAtMs,
  endedAtMs,
  durationMs,
  source: startedAtMs === null ? "integration" : "timer",
});

test("a day's work is its timed entries and the running timer up to now, so a running timer leaves no pause in progress", () => {
  const entries = [entry("a", NINE, NINE + 60 * MIN, 60 * MIN), entry("b", null, null, 15 * MIN)];
  const now = NINE + 120 * MIN;
  const work = workSpans(entries, NINE + 90 * MIN, now, UTC);
  // The entry without a time of day has no place on the clock.
  expect(work).toEqual([
    { startedAtMs: NINE, endedAtMs: NINE + 60 * MIN },
    { startedAtMs: NINE + 90 * MIN, endedAtMs: now },
  ]);
  // The break is 10:00 to 10:30 only: the timer has run since.
  expect(pausedMs(work, now)).toBe(30 * MIN);
  // Stopped at 10:00, the time since is a pause in progress.
  expect(pausedMs(workSpans(entries, null, now, UTC), now)).toBe(60 * MIN);
});

test("a timer forgotten past midnight works only up to that midnight, so the night is no work", () => {
  const midnight = Date.UTC(2026, 10, 28);
  const since = midnight - 60 * MIN;
  expect(workSpans([], since, midnight + 120 * MIN, UTC)).toEqual([{ startedAtMs: since, endedAtMs: midnight }]);
});
