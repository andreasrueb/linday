import { expect, test } from "bun:test";
import { continueOffer } from "./continue";

const lastWorked = { taskId: "a", title: "Write the report", endedAtMs: 10_000_000 };

test("the task worked on last is offered for an hour after it stopped, and not while a timer runs", () => {
  expect([
    continueOffer(lastWorked, false, 10_000_000),
    continueOffer(lastWorked, false, 10_000_000 + 3_599_999),
    continueOffer(lastWorked, false, 10_000_000 + 3_600_000),
    continueOffer(lastWorked, true, 10_000_000 + 60_000),
    continueOffer(null, false, 10_000_000),
  ]).toEqual([lastWorked, lastWorked, null, null, null]);
});
