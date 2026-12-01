import { expect, test } from "bun:test";
import * as Router from "@effect/ui/Router";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { PaletteTask } from "@/data/Reads";
import { DAY, NINE } from "../board/testBoard";
import { CreateTask, RunCommands } from "../io/tasks";
import { AppRoute } from "../app/routes";
import {
  CommandPaletteMessage,
  CommandPaletteNoDeps,
  PaletteBodyEvents,
  PaletteBodyMessage,
  PaletteBodyNoDeps,
} from "./CommandPalette";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const shown: PaletteTask = {
  id: "t1",
  title: "Write the report",
  description: null,
  estimateMinutes: null,
  position: 1,
  status: "ready",
  runningSinceMs: null,
  doneDay: null,
  createdAtMs: NINE - 86_400_000,
  trackedTotalMs: 0,
  labels: [],
  presence: "listed",
  plannedDay: null,
};

test("story: Escape is left to the palette, which goes back a page first; a press outside closes it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(CommandPaletteNoDeps, { today: DAY, route: AppRoute.Today(), canCreate: true });
      s.loaded("tasks", []);
      s.send(CommandPaletteMessage.PressedToggle());
      expect(s.current.model).toEqual({ mode: "search" });

      s.send(CommandPaletteMessage.RequestedCloseDialog({ reason: "escape-key" }));
      expect(s.current.model.mode).toBe("search");
      s.send(CommandPaletteMessage.RequestedCloseDialog({ reason: "outside-press" }));
      expect(s.current.model.mode).toBe("closed");
    }),
  ));

test("story: on a task's page, its deletion takes a second Enter and then shows Today", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(PaletteBodyNoDeps, {
        opened: "search",
        today: DAY,
        route: AppRoute.Task({ params: { id: "t1" } }),
        canCreate: true,
      });
      s.loaded("tasks", [shown])
        .loaded("keys", new Map())
        .loaded("labels", [])
        .loaded("plannedDays", [])
        .loaded("running", null)
        .loaded("lastWorked", null)
        .loaded("schedules", []);
      s.resolve(HtmlCommand.Focus, { found: true });

      // The shown task comes first; Tab opens its actions.
      s.send(PaletteBodyMessage.PressedKey({ key: "Tab", meta: false, shift: false })).expectExact(
        HtmlCommand.ScrollIntoView,
      );
      s.resolve(HtmlCommand.ScrollIntoView, { found: true });
      s.send(PaletteBodyMessage.Typed({ query: "delete" })).expectExact(HtmlCommand.ScrollIntoView);
      s.resolve(HtmlCommand.ScrollIntoView, { found: true });

      s.send(PaletteBodyMessage.PressedKey({ key: "Enter", meta: false, shift: false })).expectNone();
      expect(s.current.model.palette.armed).toBe("delete");
      s.send(PaletteBodyMessage.PressedKey({ key: "Enter", meta: false, shift: false })).expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({ commands: [{ _tag: "DeleteTask", taskId: "t1" }] });

      s.resolve(RunCommands, undefined).emitted(PaletteBodyEvents.Close()).expectExact(Router.Push);
      expect((s.pending[0]?.command.args as { readonly route?: unknown } | undefined)?.route).toEqual(AppRoute.Today());
      s.resolve(Router.Push, "navigated");
    }),
  ));

test("story: a second Enter before the new task is created creates nothing; a refusal allows another", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(PaletteBodyNoDeps, { opened: "create", today: DAY, route: AppRoute.Today(), canCreate: true });
      s.loaded("tasks", [])
        .loaded("keys", new Map())
        .loaded("labels", [])
        .loaded("plannedDays", [])
        .loaded("running", null)
        .loaded("lastWorked", null)
        .loaded("schedules", []);
      s.resolve(HtmlCommand.Focus, { found: true });
      s.send(PaletteBodyMessage.Typed({ query: "Book the venue" })).resolve(HtmlCommand.ScrollIntoView, { found: true });

      const enter = PaletteBodyMessage.PressedKey({ key: "Enter", meta: false, shift: false });
      s.send(enter).expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Book the venue" });
      s.keepPending(CreateTask)
        .send(enter)
        .send(PaletteBodyMessage.ClickedRow({ index: 0, meta: false, shift: false }))
        .expectExact(CreateTask)
        .fail(CreateTask, new CommandRejected({ reason: { _tag: "InvalidInput", message: "no" } }))
        .send(enter)
        .expectExact(CreateTask)
        .resolve(CreateTask, "new");
      expect(s.current.model.palette.notice).toEqual({ text: "Added to the backlog: Book the venue", bad: false });
    }),
  ));
