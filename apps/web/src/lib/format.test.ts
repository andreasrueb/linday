import { expect, test } from "bun:test";
import { formatEstimate } from "./format";

test("an estimate or what is left of it reads in hours and minutes, never as a fraction of an hour", () => {
  const workday = 480;
  expect([null, 0, 45, 60, 76, 90, 120, 125, 480, 600].map((minutes) => formatEstimate(minutes, workday))).toEqual([
    "—",
    "0m",
    "45m",
    "1h",
    "1h 16m",
    "1h 30m",
    "2h",
    "2h 5m",
    "1d",
    "10h",
  ]);
});
