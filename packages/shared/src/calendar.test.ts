import { expect, test } from "bun:test";
import { splitAtMidnights, startOfDay } from "./calendar";
import { at, minutes, zone } from "./fixtures";

test("an interval over midnight is cut into one segment per local day", () => {
  expect(splitAtMidnights(at("2026-11-02T23:50"), at("2026-11-03T00:20"), zone)).toEqual([
    { day: "2026-11-02", startedAtMs: at("2026-11-02T23:50"), endedAtMs: at("2026-11-03T00:00") },
    { day: "2026-11-03", startedAtMs: at("2026-11-03T00:00"), endedAtMs: at("2026-11-03T00:20") },
  ]);
});

test("a 25-hour day (clocks go back) stays one segment", () => {
  // Zurich leaves summer time on 25 October 2026 at 03:00.
  const start = startOfDay("2026-10-25", zone);
  const end = startOfDay("2026-10-26", zone);
  expect(end - start).toEqual(minutes(25 * 60));
  expect(splitAtMidnights(start, end, zone)).toEqual([{ day: "2026-10-25", startedAtMs: start, endedAtMs: end }]);
});

test("an empty or reversed interval has no segments", () => {
  expect([
    splitAtMidnights(at("2026-11-03T09:00"), at("2026-11-03T09:00"), zone),
    splitAtMidnights(at("2026-11-03T10:00"), at("2026-11-03T09:00"), zone),
  ]).toEqual([[], []]);
});
