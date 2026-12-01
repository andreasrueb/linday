import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DEFAULT_VIEW } from "@/lib/backlogView";
import { boardItem, DAY } from "../board/testBoard";
import { CreateTask, RunCommands } from "../io/tasks";
import { BacklogPageMessage, BacklogPageNoDeps } from "./BacklogPage";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const work = { id: "work", name: "Work", nameKey: "work", color: "#3b82f6" };
const home = { id: "home", name: "Home", nameKey: "home", color: "#22c55e" };

/** Home: "Fix the fence", "Call the plumber". Work: "Draft the report", "Send the report". In this backlog order. */
const backlog = [
  { ...boardItem("h1", 1).task, title: "Fix the fence", labels: [home] },
  { ...boardItem("w1", 2).task, title: "Draft the report", labels: [work] },
  { ...boardItem("h2", 3).task, title: "Call the plumber", labels: [home] },
  { ...boardItem("w2", 4).task, title: "Send the report", labels: [work] },
];

const page = Effect.map(Story.make(BacklogPageNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: true }), (s) =>
  s.loaded("backlog", backlog).loaded("keys", new Map()).loaded("labels", [home, work]).loaded("schedules", []),
);

test("story: a task created from a group's Add task gets that group's label", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.send(BacklogPageMessage.ClickedAddTask({ labelId: "work" }))
        .send(BacklogPageMessage.SubmittedCreateTask({ title: "Book the venue" }))
        .expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Book the venue", labelId: "work" });
      s.resolve(CreateTask, "new");

      // From "No Label", no label.
      s.send(BacklogPageMessage.ClickedAddTask({ labelId: null }))
        .send(BacklogPageMessage.SubmittedCreateTask({ title: "Water the plants" }))
        .expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Water the plants" });
      s.resolve(CreateTask, "newer");
    }),
  ));

test("story: a row dropped into another group while searching goes after the visible row above and takes that label", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      // "r" hides "Fix the fence": above "Call the plumber" in Home nothing is shown, so the row goes to the top.
      s.send(BacklogPageMessage.RequestedQuery({ query: "r" }));
      s.send(
        BacklogPageMessage.DroppedOnRow({ taskId: "w2", groupId: "home", onTaskId: "h2", lowerHalf: false }),
      ).expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({
        commands: [
          { _tag: "ReorderTask", taskId: "w2", afterTaskId: null },
          { _tag: "SetLabels", taskId: "w2", labelIds: ["home"] },
        ],
      });
      s.resolve(RunCommands, undefined);
    }),
  ));

test("story: a second Create from the search before the first is done creates nothing; a refusal allows another", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.send(BacklogPageMessage.RequestedQuery({ query: "Book the venue" }))
        .send(BacklogPageMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .keepPending(CreateTask)
        .send(BacklogPageMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .expectExact(CreateTask)
        .fail(CreateTask, new CommandRejected({ reason: { _tag: "InvalidInput", message: "no" } }))
        .send(BacklogPageMessage.ClickedCreateFromSearch({ title: "Book the venue" }))
        .expectExact(CreateTask)
        .resolve(CreateTask, "new");
      expect(s.model.query).toBe("");
    }),
  ));
