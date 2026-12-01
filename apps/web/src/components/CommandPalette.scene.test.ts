import { expect, test } from "bun:test";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { PaletteTask } from "@/data/Reads";
import { DAY, NINE } from "../board/testBoard";
import { RunCommands } from "../io/tasks";
import { AppRoute } from "../app/routes";
import { CommandPaletteNoDeps, PaletteBodyEvents, PaletteBodyNoDeps } from "./CommandPalette";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("scene: C opens the palette on a new task, but not while typing or behind a dialog, menu or popover", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CommandPaletteNoDeps, { today: DAY, route: AppRoute.Today(), canCreate: true });
      s.loaded("tasks", []);
      // `modal`: a kit dialog or menu, or a popover holding it (`HoldModal`).
      s.fireDocument("keydown", { key: "c", modal: true }).expectIgnored();
      s.fireDocument("keydown", { key: "c", editable: true }).expectIgnored();
      s.expect(HtmlLocator.role("dialog")).toBeAbsent();
      s.fireDocument("keydown", { key: "c" }).expect(HtmlLocator.role("dialog")).toExist();
    }),
  ));

const backlogTask: PaletteTask = {
  id: "t1",
  title: "Cancel the contract",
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

test("scene: off the task's page, Delete asks for a second Enter, then deletes and closes without leaving the page", () =>
  run(
    Effect.gen(function* () {
      const field = HtmlLocator.role("combobox");
      const confirm = Locator.text("Press again to delete for good");
      const s = yield* HtmlScene.make(PaletteBodyNoDeps, {
        opened: "search",
        today: DAY,
        route: AppRoute.Backlog(),
        canCreate: true,
      });
      s.loaded("tasks", [backlogTask])
        .loaded("keys", new Map())
        .loaded("labels", [])
        .loaded("plannedDays", [])
        .loaded("running", null)
        .loaded("lastWorked", null)
        .loaded("schedules", [])
        .resolve(HtmlCommand.Focus, { found: true });

      s.type(field, "cancel").resolve(HtmlCommand.ScrollIntoView, { found: true });
      s.keydown(field, "Tab").resolve(HtmlCommand.ScrollIntoView, { found: true });
      s.type(field, "delete").resolve(HtmlCommand.ScrollIntoView, { found: true });
      s.expect(confirm).toBeAbsent();

      // The first Enter only arms it.
      s.keydown(field, "Enter").expectNone().expect(confirm).toExist();
      s.keydown(field, "Enter").expectExact(RunCommands);
      expect(s.pending[0]?.command.args).toEqual({ commands: [{ _tag: "DeleteTask", taskId: "t1" }] });
      // Closed, and no navigation: the backlog stays.
      s.resolve(RunCommands, undefined).emitted(PaletteBodyEvents.Close()).expectNone();
    }),
  ));

test("scene: with Linear connected C does nothing, ⌘K still opens the palette, and a search without a match offers no task to create", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CommandPaletteNoDeps, { today: DAY, route: AppRoute.Today(), canCreate: false });
      s.loaded("tasks", []);
      s.fireDocument("keydown", { key: "c" }).expectIgnored();
      s.expect(HtmlLocator.role("dialog")).toBeAbsent();
      s.fireDocument("keydown", { key: "k", meta: true }).expect(HtmlLocator.role("dialog")).toExist();

      const body = yield* HtmlScene.make(PaletteBodyNoDeps, {
        opened: "search",
        today: DAY,
        route: AppRoute.Today(),
        canCreate: false,
      });
      body
        .loaded("tasks", [])
        .loaded("keys", new Map())
        .loaded("labels", [])
        .loaded("plannedDays", [])
        .loaded("running", null)
        .loaded("lastWorked", null)
        .loaded("schedules", [])
        .resolve(HtmlCommand.Focus, { found: true });
      body.expect(HtmlLocator.role("option", { name: /New task/ })).toBeAbsent();
      body.type(HtmlLocator.role("combobox"), "Deploy").resolve(HtmlCommand.ScrollIntoView, { found: true });
      body
        .expect(Locator.text("No task matches. Tasks come from Linear."))
        .toExist()
        .expect(Locator.text("No tasks yet. Type a title to create one."))
        .toBeAbsent();
    }),
  ));
