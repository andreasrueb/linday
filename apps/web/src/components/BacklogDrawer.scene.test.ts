import { test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DEFAULT_VIEW } from "@/lib/backlogView";
import { boardItem, DAY } from "../board/testBoard";
import { BacklogDrawerNoDeps } from "./BacklogDrawer";
import { BacklogFilterBar, BacklogFilterBarEvents } from "./BacklogFilterBar";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const addTask = HtmlLocator.role("button", { name: "Add task" });
const createDeploy = HtmlLocator.role("button", { name: "Create “Deploy”" });

test("scene: the drawer offers + and a search's Create, and with Linear connected neither", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogDrawerNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: true });
      s.loaded("backlog", [{ ...boardItem("w1", 1).task, title: "Write report" }])
        .loaded("keys", new Map())
        .loaded("labels", [])
        .loaded("schedules", []);
      s.childEmit(BacklogFilterBar, BacklogFilterBarEvents.RequestedQuery({ query: "Deploy" }));
      s.expect(addTask).toExist().expect(createDeploy).toExist();

      s.props({ today: DAY, view: DEFAULT_VIEW, canCreate: false });
      s.expect(addTask)
        .toBeAbsent()
        .expect(Locator.text("No task matches."))
        .toExist()
        .expect(createDeploy)
        .toBeAbsent();
    }),
  ));

test("scene: an empty drawer with Linear connected says where tasks come from, not how to add one", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BacklogDrawerNoDeps, { today: DAY, view: DEFAULT_VIEW, canCreate: false });
      s.loaded("backlog", []).loaded("keys", new Map()).loaded("labels", []).loaded("schedules", []);
      s.expect(
        Locator.text(
          "Nothing in the backlog. Your Linear issues appear here after the next sync; drop a task here from a day to unplan it.",
        ),
      ).toExist();
    }),
  ));
