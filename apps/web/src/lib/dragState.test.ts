import { expect, test } from "bun:test";
import {
  animates,
  dragEnded,
  dragStarted,
  dropped,
  droppedOnGap,
  enteredList,
  enteredTask,
  gapIn,
  leftList,
  listsChanged,
  NO_DRAG,
  overTask,
  pendingLanding,
} from "./dragState";

const todo = ["a", "b", "c"];
const done = ["d"];

test("a card dragged within its column opens a gap where it would land, and none right before or after itself", () => {
  const dragging = dragStarted(NO_DRAG, "a", "todo");
  // Over a's own lower half, then b's upper half: both put a where it is.
  const overSelf = overTask(enteredTask(dragging, "todo", 0), "todo", 0, true);
  expect(gapIn(overSelf, "todo", todo)).toBe(null);
  expect(gapIn(overTask(overSelf, "todo", 1, false), "todo", todo)).toBe(null);
  // b's lower half: after b, before c.
  const belowB = overTask(overSelf, "todo", 1, true);
  expect(belowB).toEqual({
    over: "todo",
    slot: { list: "todo", index: 2 },
    source: { taskId: "a", list: "todo" },
    landing: null,
  });
  expect(gapIn(belowB, "todo", todo)).toBe(2);
  // Only the column the drag is over opens.
  expect(gapIn(belowB, "done", done)).toBe(null);
});

test("a task from elsewhere opens a gap anywhere, also before the first task and below the last", () => {
  const first = overTask(enteredTask(NO_DRAG, "todo", 0), "todo", 0, false);
  expect(gapIn(first, "todo", todo)).toBe(0);
  expect(gapIn(enteredList(first, "todo", todo.length), "todo", todo)).toBe(3);
  // A card from another column never lands where it is in this one.
  const fromDone = overTask(dragStarted(NO_DRAG, "d", "done"), "todo", 0, false);
  expect(gapIn(fromDone, "todo", todo)).toBe(0);
});

test("moving from one card to the next keeps the gap, leaving the column closes it smoothly, a drop at once", () => {
  const belowA = overTask(enteredTask(NO_DRAG, "todo", 0), "todo", 0, true);
  // The host sends the leave and the enter in one event: the slot holds until the drag moves over b's halves.
  const intoB = enteredTask(leftList(belowA, "todo"), "todo", 1);
  expect(intoB).toEqual(belowA);
  // Out of the column: dark, but the slot stays, so its gap still animates closed.
  const left = leftList(intoB, "todo");
  expect(left).toEqual({ over: null, slot: { list: "todo", index: 1 }, source: null, landing: null });
  expect(gapIn(left, "todo", todo)).toBe(null);
  // Back over the same half: lit again.
  expect(overTask(left, "todo", 0, true)).toEqual(belowA);
  // Into another column's card: the slot starts before it there.
  expect(enteredTask(left, "done", 0)).toEqual({
    over: "done",
    slot: { list: "done", index: 0 },
    source: null,
    landing: null,
  });
  // A drop without a move to wait for takes the gap away at once.
  expect(dropped(belowA)).toEqual(NO_DRAG);
});

test("a drag that moves within a half changes nothing, so the view is not drawn again", () => {
  const upperB = overTask(enteredTask(NO_DRAG, "todo", 1), "todo", 1, false);
  expect(overTask(upperB, "todo", 1, false)).toBe(upperB);
  // The lower half of a is the upper half of b: the same place.
  expect(overTask(upperB, "todo", 0, true)).toBe(upperB);
  expect(enteredTask(upperB, "todo", 2)).toBe(upperB);
  expect(leftList(upperB, "done")).toBe(upperB);
  expect(dragEnded(upperB)).toBe(upperB);
});

test("the dragged card is faded until its drag ends, and a gap kept from a longer list opens at the end", () => {
  const dragging = dragStarted(NO_DRAG, "c", "todo");
  expect(dragEnded(dragging)).toEqual(NO_DRAG);
  // The slot was below 3 cards; one left the column meanwhile.
  const belowAll = enteredList(NO_DRAG, "todo", 3);
  expect(gapIn(belowAll, "todo", ["a", "b"])).toBe(2);
});

test("a drag ends once its task left the list it was dragged from, whose dragend never comes", () => {
  const dragging = dragStarted(NO_DRAG, "a", "todo");
  const shown = (lists: Record<string, ReadonlyArray<string>>) => (list: string) => lists[list] ?? [];
  // Still in Todo, wherever else the lists changed: the drag goes on.
  expect(listsChanged(dragging, shown({ todo: ["b", "a"], done: ["d"] }))).toBe(dragging);
  // Moved to Done: its element in Todo is gone, and with it the dragend.
  expect(listsChanged(dragging, shown({ todo: ["b", "c"], done: ["a", "d"] }))).toEqual(NO_DRAG);
  expect(listsChanged(NO_DRAG, shown({}))).toBe(NO_DRAG);
});

test("a drop on a gap holds it, still, until the list shows the move; the task is hidden where it was meanwhile", () => {
  // a dragged below b in Todo.
  const belowB = overTask(enteredTask(dragStarted(NO_DRAG, "a", "todo"), "todo", 1), "todo", 1, true);
  expect(animates(belowB)).toBe(true);
  const landed = dragEnded(droppedOnGap(belowB, "a", () => todo));
  const shown = (ids: ReadonlyArray<string>) => (list: string) => (list === "todo" ? ids : done);
  expect(gapIn(landed, "todo", todo)).toBe(2);
  expect(pendingLanding(landed, shown(todo))).toBe("a");
  expect(animates(landed)).toBe(false);
  // The list shows the move: the gap goes as the task takes its place, and the task shows.
  expect(gapIn(landed, "todo", ["b", "a", "c"])).toBe(null);
  expect(pendingLanding(landed, shown(["b", "a", "c"]))).toBe(null);
  // The next drag starts afresh.
  expect(dragStarted(landed, "b", "todo").landing).toBe(null);
  expect(overTask(landed, "todo", 0, false).landing).toBe(null);
  // A drop where no gap shows has nothing to hold.
  const overSelf = overTask(belowB, "todo", 0, true);
  expect(droppedOnGap(overSelf, "a", () => todo)).toEqual({ ...NO_DRAG, source: { taskId: "a", list: "todo" } });
});
