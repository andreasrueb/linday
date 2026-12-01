import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DEFAULT_VIEW } from "@/lib/backlogView";
import { BacklogFilterBar, BacklogFilterBarEvents } from "../components/BacklogFilterBar";
import { CreateTaskDialog, CreateTaskDialogEvents } from "../components/CreateTaskDialog";
import { CreateTask } from "../io/tasks";
import { boardItem, DAY } from "../board/testBoard";
import { BacklogPageNoDeps } from "./BacklogPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const docs = { id: "docs", name: "Docs", nameKey: "docs", color: "#3b82f6" };

test("scene: a group's fold button is named for what it does to which group, and says whether it is open", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogPageNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: true });
      s.loaded("backlog", [{ ...boardItem("w1", 1).task, title: "Write report", labels: [docs] }])
        .loaded("keys", new Map())
        .loaded("labels", [docs])
        .loaded("schedules", []);
      s.expect(HtmlLocator.role("button", { name: "Collapse Docs" })).toHaveAttribute("aria-expanded", "true");
      s.click(HtmlLocator.role("button", { name: "Collapse Docs" }));
      s.expect(HtmlLocator.role("button", { name: "Expand Docs" })).toHaveAttribute("aria-expanded", "false");
      // The empty "No Label" group is named too.
      s.expect(HtmlLocator.role("button", { name: "Collapse No Label" })).toExist();
    }),
  ));

test("scene: New task is in the page's header also when the list is not grouped, and creates the task without a label", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogPageNoDeps, {
        today: DAY,
        view: { ...DEFAULT_VIEW, grouped: false },
        canCreate: true,
      });
      s.loaded("backlog", [{ ...boardItem("w1", 1).task, title: "Write report", labels: [docs] }])
        .loaded("keys", new Map())
        .loaded("labels", [docs])
        .loaded("schedules", []);
      // Ungrouped, there is no group header and so no "Add task" of a group.
      s.expect(HtmlLocator.role("button", { name: "Add task" })).toBeAbsent();
      s.click(HtmlLocator.role("button", { name: "New task" }));
      s.childEmit(
        CreateTaskDialog,
        CreateTaskDialogEvents.Submitted({ title: "Plan the week", estimateMinutes: 30 }),
      ).expectExact(CreateTask);
      expect(s.pending[0]?.command.args).toEqual({ title: "Plan the week", estimateMinutes: 30 });
      s.resolve(CreateTask, "t1");
    }),
  ));

test("scene: with Linear connected the backlog offers no way to create a task: no +, and a search without a match has no Create", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogPageNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: false });
      s.loaded("backlog", [{ ...boardItem("w1", 1).task, title: "Write report", labels: [docs] }])
        .loaded("keys", new Map([["w1", "ENG-12"]]))
        .loaded("labels", [docs])
        .loaded("schedules", []);
      s.expect(HtmlLocator.role("button", { name: "New task" }))
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Add task" }))
        .toBeAbsent();

      s.childEmit(BacklogFilterBar, BacklogFilterBarEvents.RequestedQuery({ query: "Deploy" }));
      s.expect(Locator.text("No task matches."))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Create “Deploy”" }))
        .toBeAbsent();
    }),
  ));

test("scene: an empty backlog tells how to add a task, or with Linear connected where tasks come from", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogPageNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: true });
      s.loaded("backlog", []).loaded("keys", new Map()).loaded("labels", []).loaded("schedules", []);
      s.expect(Locator.text("Nothing in the backlog. Add a task with + above, or press C.")).toExist();
      s.props({ today: DAY, view: DEFAULT_VIEW, canCreate: false });
      s.expect(
        Locator.text("Nothing in the backlog. The issues assigned to you in Linear appear here after the next sync."),
      ).toExist();
    }),
  ));
