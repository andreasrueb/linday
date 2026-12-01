import { expect, test } from "bun:test";
import type { Command, CommandRejected } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Commands } from "@/data/Commands";
import { type BoardItem, Reads } from "@/data/Reads";
import { runTest, setLocalTime, type TestServices } from "@/data/testing";
import { projectBoard } from "./boardProjection";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");

const run = Effect.fn("run")(function* (commands: ReadonlyArray<Command>) {
  yield* (yield* Commands).executeAll(commands);
});

/** Timer entry ids are random in the database and made up in the projection. */
const comparable = (board: ReadonlyArray<BoardItem>) =>
  board.map((item) => ({ ...item, entries: item.entries.map((entry) => ({ ...entry, id: "entry" })) }));

/**
 * Projects `commands` onto `day`'s board after `setup`, runs them for real, and
 * returns both boards and the one before, so a test can check they agree and
 * that the commands changed something.
 */
type Setup = Effect.Effect<void, CommandRejected, TestServices>;

const projectAndRun = (setup: Setup, day: string, commands: ReadonlyArray<Command>) =>
  runTest(
    Effect.gen(function* () {
      yield* setup;
      const reads = yield* Reads;
      const before = yield* reads.board(day);
      const projected = projectBoard(before, commands, day, yield* Clock.currentTimeMillis, zone);
      yield* (yield* Commands).executeAll(commands).pipe(Effect.ignore);
      const saved = yield* reads.board(day);
      return { before: comparable(before), projected: comparable(projected), saved: comparable(saved) };
    }),
  );

/** Today (3 November): a running since 09:00, b paused, c not started, d done; all planned. */
const today: Setup = Effect.gen(function* () {
  yield* setLocalTime("2026-11-03T08:00");
  yield* run([
    { _tag: "CreateTask", id: "a", title: "Running" },
    { _tag: "CreateTask", id: "b", title: "Paused" },
    { _tag: "CreateTask", id: "c", title: "Not started" },
    { _tag: "CreateTask", id: "d", title: "Done" },
    ...(["a", "b", "c", "d"] as const).map((taskId): Command => ({ _tag: "Plan", taskId, day: "2026-11-03" })),
    { _tag: "Start", taskId: "b" },
  ]);
  yield* setLocalTime("2026-11-03T08:30");
  yield* run([
    { _tag: "Pause", taskId: "b" },
    { _tag: "Finish", taskId: "d" },
  ]);
  yield* setLocalTime("2026-11-03T09:00");
  yield* run([{ _tag: "Start", taskId: "a" }]);
  yield* setLocalTime("2026-11-03T10:00");
});

const drops: ReadonlyArray<{ readonly name: string; readonly commands: ReadonlyArray<Command> }> = [
  {
    name: "resuming a paused task pauses the running one",
    commands: [
      { _tag: "Start", taskId: "b" },
      { _tag: "Reorder", taskId: "b", day: "2026-11-03", placement: { afterTaskId: null } },
    ],
  },
  {
    name: "finishing the running task moves it after the done one",
    commands: [
      { _tag: "Finish", taskId: "a" },
      { _tag: "Reorder", taskId: "a", day: "2026-11-03", placement: { afterTaskId: "d" } },
    ],
  },
  {
    name: "a done task dragged to In progress is reopened and started",
    commands: [
      { _tag: "Reopen", taskId: "d" },
      { _tag: "Start", taskId: "d" },
      { _tag: "Reorder", taskId: "d", day: "2026-11-03", placement: { afterTaskId: null } },
    ],
  },
  {
    name: "pausing the running task puts it between two others",
    commands: [
      { _tag: "Pause", taskId: "a" },
      { _tag: "Reorder", taskId: "a", day: "2026-11-03", placement: { afterTaskId: "b" } },
    ],
  },
  {
    name: "a drop the executor refuses leaves the board as it was",
    commands: [
      { _tag: "Start", taskId: "c" },
      { _tag: "Finish", taskId: "missing" },
    ],
  },
];

for (const drop of drops) {
  test(`the projected board equals the saved one: ${drop.name}`, async () => {
    const { before, projected, saved } = await projectAndRun(today, "2026-11-03", drop.commands);
    expect(projected).toEqual(saved);
    if (drop.name.includes("refuses")) expect(saved).toEqual(before);
    else expect(saved).not.toEqual(before);
  });
}

test("starting from yesterday's board shows it running there, without changing that day's status", async () => {
  const yesterday: Setup = Effect.gen(function* () {
    yield* setLocalTime("2026-11-02T08:00");
    yield* run([
      { _tag: "CreateTask", id: "a", title: "Yesterday" },
      { _tag: "Plan", taskId: "a", day: "2026-11-02" },
    ]);
    yield* setLocalTime("2026-11-03T10:00");
  });
  const { before, projected, saved } = await projectAndRun(yesterday, "2026-11-02", [
    { _tag: "Start", taskId: "a" },
    { _tag: "Reorder", taskId: "a", day: "2026-11-02", placement: { afterTaskId: null } },
  ]);
  expect(projected).toEqual(saved);
  expect([before[0]?.task.status, saved[0]?.task.status, saved[0]?.statusAsOfDay]).toEqual(["ready", "started", "ready"]);
});
