import { test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DAY } from "../board/testBoard";
import { CreateTaskDialogEvents, CreateTaskDialogNoDeps } from "./CreateTaskDialog";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("scene: the dialog speaks of a task, and Ctrl+Enter creates it as ⌘Enter does", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CreateTaskDialogNoDeps, { today: DAY });
      s.loaded("schedules", []);
      const dialog = HtmlLocator.role("dialog", { name: "New task" });
      const title = Locator.inside(dialog, HtmlLocator.placeholder("Task title"));
      s.type(title, "Write report");
      s.keydown(title, "Enter", { ctrl: true }).emitted(CreateTaskDialogEvents.Submitted({ title: "Write report" }));
      s.keydown(title, "Enter", { meta: true }).emitted(CreateTaskDialogEvents.Submitted({ title: "Write report" }));
      s.expect(Locator.inside(dialog, HtmlLocator.role("button", { name: "Create task" }))).toExist();
    }),
  ));
