import { expect, test } from "bun:test";
import type { TaskSummary } from "@/data/Reads";
import {
  type BacklogView,
  DEFAULT_VIEW,
  dropAfter,
  filterCount,
  groupByLabel,
  labelChoices,
  NO_LABEL,
  visibleTasks,
} from "./backlogView";

const client = { id: "l-client", name: "Client", nameKey: "client", color: "blue" };
const admin = { id: "l-admin", name: "Admin", nameKey: "admin", color: "orange" };
const bug = { id: "l-bug", name: "Bug", nameKey: "bug", color: "red" };

const task = (id: string, title: string, overrides: Partial<TaskSummary> = {}): TaskSummary => ({
  id,
  title,
  description: null,
  estimateMinutes: null,
  position: 1000 * id.charCodeAt(0),
  status: "ready",
  runningSinceMs: null,
  doneDay: null,
  createdAtMs: 0,
  trackedTotalMs: 0,
  labels: [],
  presence: "listed",
  ...overrides,
});

// In backlog order a to f; created in another order, with estimates on each side of the bucket limits.
const tasks = [
  task("a", "Fix invoice rounding", { labels: [client, bug], estimateMinutes: 60, createdAtMs: 300 }),
  task("b", "Book the train", { labels: [admin], estimateMinutes: 15, createdAtMs: 600 }),
  task("c", "Read the release notes", { createdAtMs: 100 }),
  task("d", "Migrate the invoice report", { labels: [client], estimateMinutes: 240, createdAtMs: 500 }),
  task("e", "Import time off", { labels: [client], estimateMinutes: 241, createdAtMs: 200 }),
  task("f", "Prepare the retro", { estimateMinutes: 61, createdAtMs: 400 }),
];
const keys = new Map([
  ["a", "WEB-318"],
  ["d", "WEB-297"],
]);

const view = (overrides: Partial<BacklogView> = {}): BacklogView => ({ ...DEFAULT_VIEW, ...overrides });
const shown = (overrides: Partial<BacklogView> = {}, query = "") =>
  visibleTasks(tasks, keys, view(overrides), query).map((t) => t.id);

test("without search or filters every task shows, in backlog order whatever order they arrive in", () => {
  expect(visibleTasks([...tasks].reverse(), keys, DEFAULT_VIEW, "").map((t) => t.id)).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ]);
});

test("the search needs every word, in the title, the Linear key or a label name", () => {
  expect(shown({}, "INVOICE")).toEqual(["a", "d"]);
  expect(shown({}, "invoice report")).toEqual(["d"]);
  expect(shown({}, "web-318")).toEqual(["a"]);
  expect(shown({}, "admin")).toEqual(["b"]);
  expect(shown({}, "invoice train")).toEqual([]);
});

test("a label filter shows tasks with any selected label, and unlabelled ones only when asked for", () => {
  expect(shown({ labels: [bug.id, admin.id] })).toEqual(["a", "b"]);
  expect(shown({ labels: [NO_LABEL] })).toEqual(["c", "f"]);
  expect(shown({ labels: [NO_LABEL, admin.id] })).toEqual(["b", "c", "f"]);
});

test("an estimate filter puts 1h and 4h in the lower size, and no estimate in none of them", () => {
  expect(shown({ estimates: ["short"] })).toEqual(["a", "b"]);
  expect(shown({ estimates: ["medium"] })).toEqual(["d", "f"]);
  expect(shown({ estimates: ["long"] })).toEqual(["e"]);
  expect(shown({ estimates: ["none"] })).toEqual(["c"]);
});

test("a source filter tells tasks with a Linear issue from the user's own", () => {
  expect(shown({ sources: ["linear"] })).toEqual(["a", "d"]);
  expect(shown({ sources: ["own"] })).toEqual(["b", "c", "e", "f"]);
});

test("filters of different kinds and the search all have to match", () => {
  expect(shown({ labels: [client.id], estimates: ["short", "medium"] })).toEqual(["a", "d"]);
  expect(shown({ labels: [client.id], estimates: ["short", "medium"], sources: ["linear"] }, "report")).toEqual(["d"]);
  expect(filterCount(view({ labels: [client.id, bug.id], sources: ["own"] }))).toBe(2);
});

test("sorting by age or estimate orders the tasks, without an estimate last, and leaves the input as it was", () => {
  const input = [...tasks];
  expect(visibleTasks(input, keys, view({ sort: "newest" }), "").map((t) => t.id)).toEqual(["b", "d", "f", "a", "e", "c"]);
  expect(shown({ sort: "oldest" })).toEqual(["c", "e", "a", "f", "d", "b"]);
  expect(shown({ sort: "estimate" })).toEqual(["b", "a", "f", "d", "e", "c"]);
  expect(input).toEqual(tasks);
});

test("tasks with the same sort value keep their backlog order", () => {
  const same = [task("b", "Second", { estimateMinutes: 30 }), task("a", "First", { estimateMinutes: 30 })];
  expect(visibleTasks(same, keys, view({ sort: "estimate" }), "").map((t) => t.id)).toEqual(["a", "b"]);
  expect(visibleTasks(same, keys, view({ sort: "newest" }), "").map((t) => t.id)).toEqual(["a", "b"]);
});

test("the list groups by first label: no label first, then by name, each in the order given", () => {
  const groups = groupByLabel(visibleTasks(tasks, keys, view({ sort: "newest" }), ""), true);
  expect(groups.map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([
    [NO_LABEL, ["f", "c"]],
    [admin.id, ["b"]],
    [client.id, ["d", "a", "e"]],
  ]);
});

test("the empty no-label group stays as a drop target only while nothing is filtered", () => {
  const labelled = tasks.filter((t) => t.labels.length > 0);
  expect(groupByLabel(labelled, true).map((g) => g.id)).toEqual([NO_LABEL, admin.id, client.id]);
  expect(groupByLabel(labelled, false).map((g) => g.id)).toEqual([admin.id, client.id]);
});

test("the filter offers the labels on backlog tasks, and keeps a selected one whose tasks have left", () => {
  const unused = { id: "l-idea", name: "Idea", nameKey: "idea", color: "green" };
  const all = [unused, client, bug, admin];
  expect(labelChoices(tasks, all, [])).toEqual({ labels: [admin, bug, client], noLabel: true });
  expect(labelChoices([tasks[1]!], all, [unused.id, NO_LABEL])).toEqual({ labels: [admin, unused], noLabel: true });
  expect(labelChoices([tasks[1]!], all, [])).toEqual({ labels: [admin], noLabel: false });
});

test("a task dropped in a filtered list goes after the task shown above it", () => {
  const filtered = visibleTasks(tasks, keys, view({ labels: [client.id] }), "").map((task) => task.id); // a, d, e
  // a dragged down one place: below d, not below b, which sits at that index in the whole backlog.
  expect(dropAfter(filtered, "a", { taskId: "e", lowerHalf: false })).toBe("d");
  expect(dropAfter(filtered, "e", { taskId: "a", lowerHalf: true })).toBe("a");
  expect(dropAfter(filtered, "e", { taskId: "a", lowerHalf: false })).toBe(null);
  // Dropped just above the task below it: after the one above, never after itself.
  expect(dropAfter(filtered, "d", { taskId: "e", lowerHalf: false })).toBe("a");
  // From a board into the list, below the rows: the task is not among the shown ones yet.
  expect(dropAfter(filtered, "x", null)).toBe("e");
});
