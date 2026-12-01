import { expect, test } from "bun:test";
import type { TaskStatus } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import type { PaletteTask } from "@/data/Reads";
import { estimateOptions } from "@/lib/estimates";
import { formatDay } from "@/lib/format";
import { initialPalette, type PalettePage } from "@/lib/paletteState";
import { DAY, NINE, TOMORROW } from "../board/testBoard";
import { type PaletteInput, paletteRows } from "./paletteRows";

const task = (
  id: string,
  options: { readonly status?: TaskStatus; readonly runningSinceMs?: number; readonly plannedDay?: string | null } = {},
): PaletteTask => ({
  id,
  title: `Task ${id}`,
  description: null,
  estimateMinutes: null,
  position: id.charCodeAt(0),
  status: options.status ?? "ready",
  runningSinceMs: options.runningSinceMs ?? null,
  doneDay: null,
  createdAtMs: NINE - 86_400_000,
  trackedTotalMs: 0,
  labels: [],
  presence: "listed",
  plannedDay: options.plannedDay === undefined ? DAY : options.plannedDay,
});

const input = (tasks: ReadonlyArray<PaletteTask>, page: PalettePage, overrides: Partial<PaletteInput> = {}): PaletteInput => ({
  state: { ...initialPalette("search"), page },
  today: DAY,
  tasks,
  loaded: true,
  keys: new Map(),
  labels: [],
  days: [],
  running: null,
  nowMs: NINE,
  zone: DateTime.zoneMakeOffset(0),
  offer: null,
  estimateOptions: estimateOptions(480),
  workdayMinutes: 480,
  onBacklog: false,
  shownTaskId: null,
  canCreate: true,
  ...overrides,
});

test("on a running task's page its own row comes first and pauses it, without a second pause row; paused work leads today's", () => {
  const running = task("r", { status: "started", runningSinceMs: NINE - 60_000 });
  const rows = paletteRows(
    input(
      [task("a"), task("p", { status: "started" }), running],
      { _tag: "root" },
      {
        running: { taskId: "r", title: "Task r", runningSinceMs: NINE - 60_000 },
        shownTaskId: "r",
      },
    ),
  );
  expect(rows.filter((row) => row.section !== "Go to" && row.section !== "Create").map((row) => [row.section, row.id])).toEqual([
    ["This task", "task:r"],
    ["Today", "task:p"],
    ["Today", "task:a"],
  ]);
  expect(rows[0]?.action).toEqual({ _tag: "Task", taskId: "r", primary: { _tag: "Pause", taskId: "r" } });
});

test("planning a planned task moves it from its day; its own day only closes, and Backlog unplans it", () => {
  const rows = paletteRows(input([task("a", { plannedDay: TOMORROW })], { _tag: "plan", taskId: "a" }));
  expect(rows.map((row) => [row.label, row.checked ?? false, row.action])).toEqual([
    [
      { _tag: "Text", text: "Today" },
      false,
      { _tag: "Execute", commands: [{ _tag: "Reschedule", taskId: "a", from: TOMORROW, to: DAY }], stay: false },
    ],
    [{ _tag: "Text", text: "Tomorrow" }, true, { _tag: "Close" }],
    ...[4, 5, 6, 7, 8].map((date) => [
      { _tag: "Text", text: formatDay(`2026-11-0${date}`, DAY) },
      false,
      {
        _tag: "Execute",
        commands: [{ _tag: "Reschedule", taskId: "a", from: TOMORROW, to: `2026-11-0${date}` }],
        stay: false,
      },
    ]),
    [
      { _tag: "Text", text: "Backlog" },
      false,
      { _tag: "Execute", commands: [{ _tag: "Unplan", taskId: "a", day: TOMORROW }], stay: false },
    ],
  ]);
});

test("a task's actions: delete waits for a second Enter, and taking it off today says so", () => {
  const page: PalettePage = { _tag: "task", taskId: "a" };
  const first = paletteRows(input([task("a")], page));
  expect(first.map((row) => row.id)).toEqual([
    "start",
    "finish",
    "open",
    "plan",
    "estimate",
    "label",
    "time",
    "unplan",
    "delete",
  ]);
  expect(first.find((row) => row.id === "unplan")?.label).toEqual({ _tag: "Text", text: "Remove from today" });
  const last = (rows: typeof first) => ({ hints: rows.at(-1)?.hints, action: rows.at(-1)?.action });
  expect(last(first)).toEqual({ hints: [["↵", "Delete"]], action: { _tag: "Delete", taskId: "a", armed: false } });

  const armed = paletteRows({ ...input([task("a")], page), state: { ...initialPalette("search"), page, armed: "delete" } });
  expect(last(armed)).toEqual({
    hints: [["↵", "Press again to delete for good"]],
    action: { _tag: "Delete", taskId: "a", armed: true },
  });
});

test("a timer started at 23:00 and seen at 02:00 counts 1h, to the midnight it stopped at, in its pause row and its task's time", () => {
  const since = Date.UTC(2026, 10, 2, 23);
  const running = {
    ...task("r", { status: "started", runningSinceMs: since, plannedDay: TOMORROW }),
    trackedTotalMs: 30 * 60_000,
  };
  const at = (query: string) =>
    paletteRows({
      ...input(
        [running],
        { _tag: "root" },
        {
          today: TOMORROW,
          running: { taskId: "r", title: "Task r", runningSinceMs: since },
          nowMs: Date.UTC(2026, 10, 3, 2),
        },
      ),
      state: { ...initialPalette("search"), page: { _tag: "root" }, query },
    }).flatMap((row) => (row.id === "pause" || row.id === "task:r" ? [[row.id, row.detail]] : []));
  expect([...at(""), ...at("Task r")]).toEqual([
    ["pause", [{ _tag: "Text", text: "1h" }]],
    ["task:r", [{ _tag: "Text", text: "1h 30m" }]],
  ]);
});

test("with Linear connected the palette offers no New task and no Create task, but finds and acts on a task as before", () => {
  const ids = (rows: ReturnType<typeof paletteRows>) => rows.map((row) => row.id);
  const root: PalettePage = { _tag: "root" };
  const typed = (page: PalettePage, query: string) => ({ ...initialPalette("search"), page, query });
  const tasks = [task("a")];

  expect(ids(paletteRows(input(tasks, root))).filter((id) => id === "new")).toEqual(["new"]);
  expect(ids(paletteRows(input(tasks, root, { canCreate: false }))).filter((id) => id === "new")).toEqual([]);

  // A search finds the task, and Create task only follows it while tasks can be created.
  expect(ids(paletteRows(input(tasks, root, { state: typed(root, "Task a") })))).toEqual(["task:a", "new", "create"]);
  expect(ids(paletteRows(input(tasks, root, { state: typed(root, "Task a"), canCreate: false })))).toEqual(["task:a"]);
  expect(
    paletteRows(input(tasks, { _tag: "create" }, { state: typed({ _tag: "create" }, "Write report"), canCreate: false })),
  ).toEqual([]);

  // A task that exists keeps all its actions.
  const actions: PalettePage = { _tag: "task", taskId: "a" };
  expect(paletteRows(input(tasks, actions, { canCreate: false }))).toEqual(paletteRows(input(tasks, actions)));
});
