import { expect, test } from "bun:test";
import type { PaletteTask } from "@/data/Reads";
import { highlight, parseDuration, planDays, searchTasks } from "./palette";

const TODAY = "2026-11-24"; // a Tuesday

const task = (id: string, title: string, overrides: Partial<PaletteTask> = {}): PaletteTask => ({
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
  plannedDay: null,
  presence: "listed",
  ...overrides,
});

const bug = { id: "l1", name: "Bug", nameKey: "bug", color: "red" };

const tasks = [
  task("a", "Reinvoice the supplier"),
  task("b", "Invoice PDF: wrong VAT line", { plannedDay: "2026-11-26", labels: [bug] }),
  task("c", "Fix rounding in export", { plannedDay: TODAY }),
  task("d", "The invoice list: sticky header", { status: "done", doneDay: "2026-11-20", plannedDay: TODAY }),
  task("e", "Send the invoice", { plannedDay: TODAY }),
  task("f", "Old invoice import", { status: "done", doneDay: "2026-11-23" }),
];
const keys = new Map([
  ["c", "DEV-412"],
  ["a", "DEV-41"],
]);

const found = (query: string) => searchTasks(tasks, keys, query, TODAY).map((match) => [match.section, match.task.id]);

test("results are grouped today, planned, backlog, done, the latest done first", () => {
  expect(found("invoice")).toEqual([
    ["Today", "e"],
    ["Planned", "b"],
    ["Backlog", "a"],
    ["Done", "f"],
    ["Done", "d"],
  ]);
});

test("every word must match, in any order, in title, Linear key or label", () => {
  expect(found("vat INVOICE")).toEqual([["Planned", "b"]]);
  expect(found("invoice bug")).toEqual([["Planned", "b"]]);
  expect(found("dev-412")).toEqual([["Today", "c"]]);
  expect(found("invoice export")).toEqual([]);
});

test("an exact key ranks above a key that only contains the word", () => {
  const backlog = [task("a", "Second"), task("b", "First")];
  const both = new Map([
    ["a", "DEV-412"],
    ["b", "DEV-41"],
  ]);
  expect(searchTasks(backlog, both, "dev-41", TODAY).map((match) => match.task.id)).toEqual(["b", "a"]);
});

test("a title starting with the word ranks above one containing it", () => {
  const backlog = [task("a", "Reinvoice"), task("b", "The invoice"), task("c", "Invoice")];
  expect(searchTasks(backlog, new Map(), "inv", TODAY).map((match) => match.task.id)).toEqual(["c", "b", "a"]);
});

test("an empty query finds nothing and long sections are cut", () => {
  expect(found("  ")).toEqual([]);
  const many = Array.from({ length: 12 }, (_, i) => task(String.fromCharCode(97 + i), `Note ${i}`));
  expect(searchTasks(many, new Map(), "note", TODAY).map((match) => match.task.title)).toEqual(
    Array.from({ length: 8 }, (_, i) => `Note ${i}`),
  );
});

test("the first occurrence of each word is marked", () => {
  expect(highlight("Invoice PDF: wrong VAT", "vat inv")).toEqual([
    { text: "Inv", match: true },
    { text: "oice PDF: wrong ", match: false },
    { text: "VAT", match: true },
  ]);
  expect(highlight("Plain", "x")).toEqual([{ text: "Plain", match: false }]);
});

test("typed durations become minutes, a day as long as a working day of the schedule", () => {
  const inputs = ["45m", "45 min", "90", "1h", "1.5h", "1,5h", "1h30", "1h 30m", "1:30", "2d", " 2H "];
  // 8h24 a day, as with 42 hours over five days.
  expect(inputs.map((text) => parseDuration(text, 504))).toEqual([45, 45, 90, 60, 90, 90, 90, 90, 90, 1008, 120]);
});

test("anything that is not a duration, and zero, is refused", () => {
  expect(["", "0", "0m", "0:00", "soon", "1.5", "1h90", "-5m", "1:75"].map((text) => parseDuration(text, 480))).toEqual(
    Array.from({ length: 9 }, () => null),
  );
});

test("the plan days are the coming week, filtered by name", () => {
  expect(planDays("", TODAY)).toEqual([
    { day: "2026-11-24", label: "Today" },
    { day: "2026-11-25", label: "Tomorrow" },
    { day: "2026-11-26", label: "Thu, Nov 26" },
    { day: "2026-11-27", label: "Fri, Nov 27" },
    { day: "2026-11-28", label: "Sat, Nov 28" },
    { day: "2026-11-29", label: "Sun, Nov 29" },
    { day: "2026-11-30", label: "Mon, Nov 30" },
  ]);
  expect(planDays("fri", TODAY).map((d) => d.day)).toEqual(["2026-11-27"]);
  // Tomorrow is a Wednesday: found by its weekday too.
  expect(planDays("wednes", TODAY).map((d) => d.day)).toEqual(["2026-11-25"]);
  expect(planDays("t", TODAY).map((d) => d.day)).toEqual([
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-28",
  ]);
});

test("a typed date is the next such day, never a past or impossible one", () => {
  const typed = (query: string) => planDays(query, TODAY).map((d) => d.day);
  expect(typed("12.12")).toEqual(["2026-12-12"]);
  expect(typed("24.11.")).toEqual(["2026-11-24"]);
  // Already over this year.
  expect(typed("23.11")).toEqual(["2027-11-23"]);
  expect(typed("3.1.2027")).toEqual(["2027-01-03"]);
  expect(typed("2026-12-01")).toEqual(["2026-12-01"]);
  expect(typed("2026-11-23")).toEqual([]);
  expect(typed("23.11.2026")).toEqual([]);
  expect(typed("31.2")).toEqual([]);
});
