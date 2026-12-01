import { expect, test } from "bun:test";
import { monthsOf, outsideShares } from "./pullPlan";

const DAY = "2026-11-12";

test("a range is cut at the end of each month", () => {
  expect([
    monthsOf("2026-01-30", "2026-03-01"),
    monthsOf("2026-05-04", "2026-05-04"),
    monthsOf("2026-05-05", "2026-05-04"),
  ]).toEqual([
    [
      { from: "2026-01-30", to: "2026-01-31" },
      { from: "2026-02-01", to: "2026-02-28" },
      { from: "2026-03-01", to: "2026-03-01" },
    ],
    [{ from: "2026-05-04", to: "2026-05-04" }],
    [],
  ]);
});

test("work outside the list gets only the Everhour time linday holds nowhere else that day", () => {
  // Layouts is listed: 3h booked by linday, 30m more in Everhour. "a" booked 1h to
  // ev:old before it moved to another Everhour task. Planning was booked in Everhour only.
  const day = (taskId: string, seconds: number) => ({ taskId, day: DAY, seconds });
  const shares = outsideShares(
    [day("ev:layouts", 12_600), day("ev:planning", 7_200), day("ev:old", 3_600), day("ev:noise", 30)],
    new Map([["ev:layouts", [{ taskId: "layouts", presence: "listed" as const }]]]),
    [
      { taskId: "layouts", day: DAY, bookedS: 10_800 },
      { taskId: "a", day: DAY, bookedS: 3_600 },
    ],
  );
  expect(shares).toEqual(
    new Map([
      [`ev:planning|${DAY}`, 7_200],
      [`ev:old|${DAY}`, 0],
      [`ev:noise|${DAY}`, 0],
    ]),
  );
});
