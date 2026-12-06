import { expect, test } from "bun:test";
import { parsePoint, pointSummary, pointText } from "./linearPoints";

test("a typed rule is minutes per point: hours by default, minutes when said, nothing for an empty field", () => {
  expect(["2", "1.5", "1,5h", "1h 30m", "1:30", "45m", " 30 min ", ""].map(parsePoint)).toEqual([
    { minutes: 120 },
    { minutes: 90 },
    { minutes: 90 },
    { minutes: 90 },
    { minutes: 90 },
    { minutes: 45 },
    { minutes: 30 },
    { minutes: null },
  ]);
});

test("nothing, more than a week and words are refused; a week itself is allowed, in hours and in minutes", () => {
  expect(["0", "0m", "169", "10081m", "two", "-1", "1h 90m"].map(parsePoint)).toEqual([
    "invalid",
    "invalid",
    "invalid",
    "invalid",
    "invalid",
    "invalid",
    "invalid",
  ]);
  expect(["168", "10080m"].map(parsePoint)).toEqual([{ minutes: 10080 }, { minutes: 10080 }]);
});

test("a saved rule reads back as it parses, and says what three points get", () => {
  expect([120, 90, 45].map((minutes) => parsePoint(pointText(minutes)))).toEqual([
    { minutes: 120 },
    { minutes: 90 },
    { minutes: 45 },
  ]);
  expect([pointText(undefined), pointSummary(undefined), pointSummary(90)]).toEqual([
    "",
    "Estimates in Linear are not used.",
    "An issue estimated at 3 points gets 4h 30m.",
  ]);
});
