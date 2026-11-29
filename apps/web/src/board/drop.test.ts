import { expect, test } from "bun:test";
import { toCard } from "@/lib/cards";
import { groupByLabel } from "@/lib/backlogView";
import { dragEnded, dragStarted, droppedOnGap, enteredTask, NO_DRAG, overTask } from "@/lib/dragState";
import {
  boardDrop,
  commandsForDrop,
  DRAWER_LIST,
  drawerDrop,
  drawerGap,
  listDrop,
  listGap,
  planningDrop,
} from "./drop";
import { board, boardItem, DAY, NINE, TOMORROW } from "./testBoard";

const cards = board.map((item) => toCard(item, DAY, DAY, NINE + 60_000));

test("a backlog task dropped on In Progress is planned after that column's last card and started", () => {
  expect(commandsForDrop(cards, "new", null, { _tag: "Column", column: "inProgress" }, DAY)).toEqual([
    { _tag: "Plan", taskId: "new", day: DAY, placement: { afterTaskId: "r" } },
    { _tag: "Start", taskId: "new" },
  ]);
});

test("a card dropped on the lower half of the card below it moves after that card", () => {
  expect(commandsForDrop(cards, "a", DAY, { _tag: "Card", taskId: "b", lowerHalf: true }, DAY)).toEqual([
    { _tag: "Reorder", taskId: "a", day: DAY, placement: { afterTaskId: "b" } },
  ]);
});

test("a card dropped where it already is writes nothing", () => {
  expect(commandsForDrop(cards, "a", DAY, { _tag: "Card", taskId: "b", lowerHalf: false }, DAY)).toEqual([]);
  expect(commandsForDrop(cards, "b", DAY, { _tag: "Column", column: "todo" }, DAY)).toEqual([]);
});

test("the running card dropped on Todo is paused and placed first", () => {
  expect(commandsForDrop(cards, "r", DAY, { _tag: "Card", taskId: "a", lowerHalf: false }, DAY)).toEqual([
    { _tag: "Pause", taskId: "r" },
    { _tag: "Reorder", taskId: "r", day: DAY, placement: { afterTaskId: null } },
  ]);
});

test("a card from another day's board is not moved by this board", () => {
  expect(commandsForDrop(cards, "a", "2026-11-01", { _tag: "Column", column: "done" }, DAY)).toEqual([]);
});


const tomorrowsCards = board.map((item) => toCard({ ...item, day: TOMORROW }, TOMORROW, DAY, NINE));

test("a start on another day's board waits for a yes, the same drop on today's board starts at once", () => {
  const start = [
    { _tag: "Plan", taskId: "new", day: TOMORROW, placement: { afterTaskId: null } },
    { _tag: "Start", taskId: "new" },
  ];
  expect(boardDrop(tomorrowsCards, "new", null, { _tag: "Column", column: "inProgress" }, TOMORROW, DAY)).toEqual({
    _tag: "ConfirmStart",
    commands: start,
  });
  expect(boardDrop(tomorrowsCards, "a", TOMORROW, { _tag: "Column", column: "inProgress" }, TOMORROW, DAY)).toEqual({
    _tag: "ConfirmStart",
    commands: [
      { _tag: "Start", taskId: "a" },
      { _tag: "Reorder", taskId: "a", day: TOMORROW, placement: { afterTaskId: null } },
    ],
  });
  expect(boardDrop(cards, "a", DAY, { _tag: "Column", column: "inProgress" }, DAY, DAY)).toEqual({
    _tag: "Move",
    commands: [
      { _tag: "Start", taskId: "a" },
      { _tag: "Reorder", taskId: "a", day: DAY, placement: { afterTaskId: "r" } },
    ],
  });
});

test("on another day's board a move that starts nothing runs without asking, and a drop that changes nothing does nothing", () => {
  expect(boardDrop(tomorrowsCards, "a", TOMORROW, { _tag: "Column", column: "done" }, TOMORROW, DAY)).toEqual({
    _tag: "Move",
    commands: [
      { _tag: "Finish", taskId: "a" },
      { _tag: "Reorder", taskId: "a", day: TOMORROW, placement: { afterTaskId: "d" } },
    ],
  });
  expect(boardDrop(tomorrowsCards, "b", TOMORROW, { _tag: "Card", taskId: "a", lowerHalf: true }, TOMORROW, DAY)).toEqual({
    _tag: "Nothing",
  });
});

/** Today: a, b. Tomorrow: c. */
const plan = new Map<string, ReadonlyArray<string>>([
  [DAY, ["a", "b"]],
  [TOMORROW, ["c"]],
]);

test("a backlog task dropped on a planning day is planned after the card above the drop point", () => {
  expect(planningDrop(plan, "new", null, DAY, { _tag: "Card", taskId: "b", lowerHalf: false })).toEqual({
    _tag: "Plan",
    taskId: "new",
    day: DAY,
    placement: { afterTaskId: "a" },
  });
  expect(planningDrop(plan, "new", null, TOMORROW, { _tag: "Day" })).toEqual({
    _tag: "Plan",
    taskId: "new",
    day: TOMORROW,
    placement: { afterTaskId: "c" },
  });
});

test("a card dropped on another planning day is rescheduled there, within its day reordered", () => {
  expect(planningDrop(plan, "a", DAY, TOMORROW, { _tag: "Card", taskId: "c", lowerHalf: false })).toEqual({
    _tag: "Reschedule",
    taskId: "a",
    from: DAY,
    to: TOMORROW,
    placement: { afterTaskId: null },
  });
  expect(planningDrop(plan, "a", DAY, DAY, { _tag: "Day" })).toEqual({
    _tag: "Reorder",
    taskId: "a",
    day: DAY,
    placement: { afterTaskId: "b" },
  });
});

test("a planning card dropped where it already is writes nothing", () => {
  expect(planningDrop(plan, "b", DAY, DAY, { _tag: "Day" })).toBe(null);
  expect(planningDrop(plan, "a", DAY, DAY, { _tag: "Card", taskId: "b", lowerHalf: false })).toBe(null);
  expect(planningDrop(plan, "a", DAY, DAY, { _tag: "Card", taskId: "a", lowerHalf: true })).toBe(null);
});

/** The backlog in manual order: a, b, c, d. */
const backlog = ["a", "b", "c", "d"].map((id, i) => boardItem(id, i + 1).task);
const without = (id: string) => backlog.filter((task) => task.id !== id);

test("a card from a board dropped anywhere on the drawer leaves that day's plan, never reorders the backlog", () => {
  expect(drawerDrop(backlog, "r", DAY, { _tag: "Row", taskId: "b", lowerHalf: true }, "manual")).toEqual({
    _tag: "Unplan",
    day: DAY,
  });
  expect(drawerDrop(backlog, "r", "2026-11-05", { _tag: "End" }, "estimate")).toEqual({
    _tag: "Unplan",
    day: "2026-11-05",
  });
});

test("a backlog task dropped while searching goes after the visible task above the drop point", () => {
  // Searching hides b: d dropped on the upper half of c lands after a, not after the hidden b.
  const shown = without("b");
  expect(drawerDrop(shown, "d", null, { _tag: "Row", taskId: "c", lowerHalf: false }, "manual")).toEqual({
    _tag: "Reorder",
    afterTaskId: "a",
  });
  expect(drawerDrop(shown, "d", null, { _tag: "Row", taskId: "a", lowerHalf: false }, "manual")).toEqual({
    _tag: "Reorder",
    afterTaskId: null,
  });
  expect(drawerDrop(backlog, "a", null, { _tag: "End" }, "manual")).toEqual({ _tag: "Reorder", afterTaskId: "d" });
});

test("a drop within the drawer where the task already is, or on a sorted backlog, changes nothing", () => {
  expect(drawerDrop(backlog, "c", null, { _tag: "Row", taskId: "b", lowerHalf: true }, "manual")).toEqual({
    _tag: "Nothing",
  });
  expect(drawerDrop(backlog, "c", null, { _tag: "Row", taskId: "d", lowerHalf: false }, "manual")).toEqual({
    _tag: "Nothing",
  });
  expect(drawerDrop(backlog, "a", null, { _tag: "End" }, "newest")).toEqual({ _tag: "Nothing" });
});

const work = { id: "work", name: "Work", nameKey: "work", color: "#3b82f6" };
const home = { id: "home", name: "Home", nameKey: "home", color: "#22c55e" };
const urgent = { id: "urgent", name: "Urgent", nameKey: "urgent", color: "#ef4444" };
const task = (id: string, position: number, labels: ReadonlyArray<typeof work> = []) => ({
  ...boardItem(id, position).task,
  labels,
});
/** No label: n. Home: h1. Work: w1, w2 (urgent too), w3. */
const groups = groupByLabel(
  [
    task("w1", 1, [work]),
    task("n", 2),
    task("w2", 3, [work, urgent]),
    task("h1", 4, [home]),
    task("w3", 5, [work]),
  ],
  true,
);

test("a task dropped into another label group goes after the row above and takes that label instead, keeping its others", () => {
  expect(listDrop(groups, "w2", { _tag: "Row", groupId: "home", taskId: "h1", lowerHalf: true }, "manual")).toEqual([
    { _tag: "ReorderTask", taskId: "w2", afterTaskId: "h1" },
    { _tag: "SetLabels", taskId: "w2", labelIds: ["home", "urgent"] },
  ]);
  // Into "No Label": the label it was grouped by goes, at the top of that group.
  expect(listDrop(groups, "w1", { _tag: "Row", groupId: "__no_label__", taskId: "n", lowerHalf: false }, "manual")).toEqual([
    { _tag: "ReorderTask", taskId: "w1", afterTaskId: null },
    { _tag: "SetLabels", taskId: "w1", labelIds: [] },
  ]);
});

test("within its group a task is reordered after the row above the drop point, and dropped where it is writes nothing", () => {
  expect(listDrop(groups, "w1", { _tag: "Group", groupId: "work" }, "manual")).toEqual([
    { _tag: "ReorderTask", taskId: "w1", afterTaskId: "w3" },
  ]);
  expect(listDrop(groups, "w3", { _tag: "Row", groupId: "work", taskId: "w2", lowerHalf: true }, "manual")).toEqual([]);
  expect(listDrop(groups, "w2", { _tag: "Row", groupId: "work", taskId: "w2", lowerHalf: false }, "manual")).toEqual([]);
});

test("a sorted list only changes the label of a task dropped into another group", () => {
  expect(listDrop(groups, "n", { _tag: "Group", groupId: "work" }, "newest")).toEqual([
    { _tag: "SetLabels", taskId: "n", labelIds: ["work"] },
  ]);
  expect(listDrop(groups, "w1", { _tag: "Group", groupId: "work" }, "newest")).toEqual([]);
});

test("the drawer opens a gap for a row dragged within it in manual order only", () => {
  const shown = ["a", "b", "c"].map((id, i) => boardItem(id, i + 1).task);
  // Over b's lower half: before c.
  const overB = overTask(enteredTask(NO_DRAG, DRAWER_LIST, 1), DRAWER_LIST, 1, true);
  expect(drawerGap(dragStarted(overB, "a", DRAWER_LIST), shown, "manual")).toBe(2);
  // A card from a board leaves its day wherever it lands; a sorted backlog puts the row where the sort says.
  expect(drawerGap(overB, shown, "manual")).toBe(null);
  expect(drawerGap(dragStarted(overB, "a", DRAWER_LIST), shown, "newest")).toBe(null);
  // Dropped there, with the drag over: the gap holds until the drawer shows the row in its place.
  const ids = shown.map((task) => task.id);
  const landing = dragEnded(droppedOnGap(dragStarted(overB, "a", DRAWER_LIST), "a", () => ids));
  expect(drawerGap(landing, shown, "manual")).toBe(2);
});

test("a backlog group opens a gap for a row from another group in manual order, and none when sorted", () => {
  const home = groups.find((group) => group.id === "home")!;
  const belowH1 = overTask(dragStarted(enteredTask(NO_DRAG, "home", 0), "w1", "work"), "home", 0, true);
  expect(listGap(belowH1, home, "manual")).toBe(1);
  expect(listGap(belowH1, home, "newest")).toBe(null);
});
