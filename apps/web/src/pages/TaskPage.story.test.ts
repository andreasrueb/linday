import { expect, test } from "bun:test";
import { CommandRejected } from "@linday/shared";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { boardItem, DAY, NINE } from "../board/testBoard";
import { RunCommand } from "../io/tasks";
import { TaskPageMessage, TaskPageNoDeps } from "./TaskPage";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const task = { ...boardItem("t", 1).task, title: "Write the report", description: "For Friday" };
const detail = (changes: Partial<typeof task> = {}, durationMs?: number) =>
  Option.some({
    task: { ...task, ...changes },
    days: [],
    entries:
      durationMs === undefined
        ? []
        : [
            {
              id: "e1",
              taskId: "t",
              day: DAY,
              startedAtMs: NINE,
              endedAtMs: NINE + durationMs,
              durationMs,
              source: "manual" as const,
            },
          ],
  });

const linked = Option.some({
  state: "linked" as const,
  remote: {
    identifier: "ENG-7",
    url: "https://linear.app/acme/issue/ENG-7",
    title: "Write the report",
    description: "For Friday",
    stateName: "In Progress",
    phase: "open" as const,
    estimate: 3,
    labels: [],
  },
});

const page = Effect.map(Story.make(TaskPageNoDeps, { id: "t", today: DAY }), (s) =>
  s.loaded("task", detail()).loaded("link", Option.none()),
);

test("story: the title is saved trimmed when it changed; a blank or unchanged one shows the saved title again", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      expect(s.current.model.title).toBe("Write the report");

      s.send(TaskPageMessage.UpdatedTitle({ title: "   " }))
        .send(TaskPageMessage.BlurredTitle())
        .expectNone();
      expect(s.current.model.title).toBe("Write the report");
      s.send(TaskPageMessage.UpdatedTitle({ title: " Write the report  " }))
        .send(TaskPageMessage.BlurredTitle())
        .expectNone();
      expect(s.current.model.title).toBe("Write the report");

      s.send(TaskPageMessage.UpdatedTitle({ title: "  Write the final report " }))
        .send(TaskPageMessage.BlurredTitle())
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({
        command: { _tag: "UpdateTask", taskId: "t", title: "Write the final report" },
      });
      s.resolve(RunCommand, undefined);

      // An emptied description is saved as none.
      s.send(TaskPageMessage.UpdatedDescription({ description: "" }))
        .send(TaskPageMessage.BlurredDescription())
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "UpdateTask", taskId: "t", description: null } });
      s.resolve(RunCommand, undefined);
    }),
  ));

test("story: a task Linear owns saves no title or description", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.loaded("link", linked);
      s.send(TaskPageMessage.UpdatedTitle({ title: "Something else" }))
        .send(TaskPageMessage.BlurredTitle())
        .expectNone();
      s.send(TaskPageMessage.UpdatedDescription({ description: "Other" }))
        .send(TaskPageMessage.BlurredDescription())
        .expectNone();
    }),
  ));

test("story: a read after another change keeps what is typed; a title saved elsewhere replaces it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.send(TaskPageMessage.UpdatedTitle({ title: "Write the rep" }));
      // Time was added: the task is read again with the same title.
      s.loaded("task", detail({}, 600_000));
      expect(s.current.model.title).toBe("Write the rep");
      expect(s.current.model.description).toBe("For Friday");

      // The title changed in the database (a Linear sync): the field shows it.
      s.loaded("task", detail({ title: "Write the annual report" }, 600_000));
      expect(s.current.model.title).toBe("Write the annual report");
    }),
  ));

const fields = (model: {
  readonly title: string;
  readonly description: string;
  readonly titleError: string | null;
  readonly descriptionError: string | null;
}) => ({
  title: model.title,
  description: model.description,
  titleError: model.titleError,
  descriptionError: model.descriptionError,
});

test("story: a refused title or description says why next to the field and shows the saved value again", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.send(TaskPageMessage.UpdatedTitle({ title: "Write the final report" }))
        .send(TaskPageMessage.BlurredTitle())
        .expectExact(RunCommand);
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "InvalidInput", message: "Too long." } }));
      expect(fields(s.current.model)).toEqual({
        title: "Write the report",
        description: "For Friday",
        titleError: "That is not valid.",
        descriptionError: null,
      });

      s.send(TaskPageMessage.UpdatedDescription({ description: "For Monday" }))
        .send(TaskPageMessage.BlurredDescription())
        .expectExact(RunCommand);
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "TaskNotFound", taskId: "t" } }));
      expect(fields(s.current.model)).toEqual({
        title: "Write the report",
        description: "For Friday",
        titleError: "That is not valid.",
        descriptionError: "This task no longer exists.",
      });

      // Typing again clears the field's message.
      s.send(TaskPageMessage.UpdatedTitle({ title: "Write" }));
      expect(fields(s.current.model)).toEqual({
        title: "Write",
        description: "For Friday",
        titleError: null,
        descriptionError: "This task no longer exists.",
      });
    }),
  ));

test("story: what is typed while a save is on its way stays when the task is read back or the save is refused", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page;
      s.send(TaskPageMessage.UpdatedTitle({ title: "Write the final report" }))
        .send(TaskPageMessage.BlurredTitle())
        .expectExact(RunCommand);
      s.keepPending(RunCommand).send(TaskPageMessage.UpdatedTitle({ title: "Write the final report today" }));
      s.loaded("task", detail({ title: "Write the final report" }));
      s.resolve(RunCommand, undefined);
      expect(s.current.model.title).toBe("Write the final report today");

      s.send(TaskPageMessage.UpdatedDescription({ description: "For Monday" }))
        .send(TaskPageMessage.BlurredDescription())
        .expectExact(RunCommand);
      s.keepPending(RunCommand).send(TaskPageMessage.UpdatedDescription({ description: "For Monday morning" }));
      s.fail(RunCommand, new CommandRejected({ reason: { _tag: "TaskNotFound", taskId: "t" } }));
      expect(fields(s.current.model)).toEqual({
        title: "Write the final report today",
        description: "For Monday morning",
        titleError: null,
        descriptionError: "This task no longer exists.",
      });
    }),
  ));
