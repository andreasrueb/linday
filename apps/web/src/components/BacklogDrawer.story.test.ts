import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DEFAULT_VIEW } from "@/lib/backlogView";
import { boardItem, DAY, NINE } from "../board/testBoard";
import { MoveOnBoard } from "../io/board";
import { CreateTask, RunCommand } from "../io/tasks";
import { BacklogDrawerMessage, BacklogDrawerNoDeps } from "./BacklogDrawer";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** The backlog in manual order; only b's title lacks "report". */
const backlog = [
  { ...boardItem("a", 1).task, title: "Draft the report" },
  { ...boardItem("b", 2).task, title: "Call the supplier" },
  { ...boardItem("c", 3).task, title: "Send the report" },
  { ...boardItem("d", 4).task, title: "File the report" },
];

const drawer = Effect.map(Story.make(BacklogDrawerNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: true }), (s) =>
  s.loaded("backlog", backlog).loaded("keys", new Map()).loaded("labels", []).loaded("schedules", []),
);

test("story: a reorder while searching goes after the visible task above, judged against the drawer's search", () =>
  run(
    Effect.gen(function* () {
      const s = yield* drawer;
      s.send(BacklogDrawerMessage.RequestedQuery({ query: "report" }));
      // b is hidden: d dropped above c lands after a, the task the user sees above it.
      s.send(BacklogDrawerMessage.DroppedOnRow({ taskId: "d", from: null, onTaskId: "c", lowerHalf: false })).expectExact(
        RunCommand,
      );
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "ReorderTask", taskId: "d", afterTaskId: "a" },
      });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("story: a card from a board dropped on the drawer leaves that day's board at once", () =>
  run(
    Effect.gen(function* () {
      const s = yield* drawer;
      // The time is read while the drag is over the drawer.
      s.send(BacklogDrawerMessage.DraggedIntoDrawer({ count: 3 })).loaded("now", NINE);
      s.send(BacklogDrawerMessage.DroppedOnRow({ taskId: "r", from: DAY, onTaskId: "b", lowerHalf: true })).expectExact(
        MoveOnBoard,
      );
      // Through `MoveOnBoard`, whose patch takes the card off the day's board before the write lands.
      expect(s.pending[0]?.command.args).toEqual({
        day: DAY,
        commands: [{ _tag: "Unplan", taskId: "r", day: DAY }],
        nowMs: NINE,
      });
      s.resolve(MoveOnBoard, undefined);
    }),
  ));

test("story: the new issue dialog's task is created with its fields only", () =>
  run(
    Effect.gen(function* () {
      const s = yield* drawer;
      s.send(BacklogDrawerMessage.SubmittedCreateTask({ title: "Call the supplier", estimateMinutes: 30 })).expectExact(
        CreateTask,
      );
      expect(s.pending[0]?.command.args).toEqual({ title: "Call the supplier", estimateMinutes: 30 });
      s.resolve(CreateTask, "t1");
    }),
  ));

test("story: a second Create from the search before the first is done creates nothing; a refusal allows another", () =>
  run(
    Effect.gen(function* () {
      const s = yield* drawer;
      s.send(BacklogDrawerMessage.RequestedQuery({ query: "Book the venue" }))
        .send(BacklogDrawerMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .keepPending(CreateTask)
        .send(BacklogDrawerMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .expectExact(CreateTask)
        .fail(CreateTask, new CommandRejected({ reason: { _tag: "InvalidInput", message: "no" } }))
        .send(BacklogDrawerMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .expectExact(CreateTask)
        .resolve(CreateTask, "new");
      expect(s.model.query).toBe("");
    }),
  ));
