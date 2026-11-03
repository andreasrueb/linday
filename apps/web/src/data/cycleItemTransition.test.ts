import { describe, expect, test } from "bun:test";
import { planCycleItemMove, type MoveContext } from "./cycleItemTransition";

function ctx(overrides: Partial<MoveContext> & Pick<MoveContext, "item">): MoveContext {
  return {
    otherInProgressIds: [],
    pastIncomplete: [],
    untrackedFutureIds: [],
    trackedSeconds: 0,
    ...overrides,
  };
}

describe("planCycleItemMove", () => {
  test("starting an item pauses the one already in progress", () => {
    const effects = planCycleItemMove(
      ctx({ item: { id: "b", status: "todo" }, otherInProgressIds: ["a"] }),
      "in_progress",
    );
    expect(effects).toEqual([
      { type: "stopTimer", itemId: "a" },
      { type: "setStatus", itemId: "a", from: "in_progress", to: "todo" },
      { type: "startTimer", itemId: "b" },
      { type: "update", itemId: "b", from: "todo", to: "in_progress" },
    ]);
  });

  test("reordering an item within In Progress keeps its one timer", () => {
    const effects = planCycleItemMove(
      ctx({ item: { id: "a", status: "in_progress" }, trackedSeconds: 60 }),
      "in_progress",
    );
    expect(effects).toEqual([
      { type: "update", itemId: "a", from: "in_progress", to: "in_progress" },
    ]);
  });

  test("finishing a carried-over copy with no tracked time finishes the original and deletes the copy", () => {
    const effects = planCycleItemMove(
      ctx({
        item: { id: "copy", status: "in_progress" },
        pastIncomplete: [{ id: "original", status: "todo" }],
        untrackedFutureIds: ["later"],
        trackedSeconds: 0,
      }),
      "done",
    );
    expect(effects).toEqual([
      { type: "stopTimer", itemId: "copy" },
      { type: "stopTimer", itemId: "original" },
      { type: "setStatus", itemId: "original", from: "todo", to: "done" },
      { type: "delete", itemId: "copy" },
    ]);
  });

  test("finishing a carried-over copy with tracked time keeps it and deletes untracked later copies", () => {
    const effects = planCycleItemMove(
      ctx({
        item: { id: "copy", status: "todo" },
        pastIncomplete: [{ id: "original", status: "in_progress" }],
        untrackedFutureIds: ["later"],
        trackedSeconds: 1,
      }),
      "done",
    );
    expect(effects).toEqual([
      { type: "stopTimer", itemId: "original" },
      { type: "setStatus", itemId: "original", from: "in_progress", to: "done" },
      { type: "delete", itemId: "later" },
      { type: "update", itemId: "copy", from: "todo", to: "done" },
    ]);
  });

  test("finishing a task planned only once keeps it even without tracked time", () => {
    const effects = planCycleItemMove(ctx({ item: { id: "a", status: "todo" } }), "done");
    expect(effects).toEqual([{ type: "update", itemId: "a", from: "todo", to: "done" }]);
  });
});
