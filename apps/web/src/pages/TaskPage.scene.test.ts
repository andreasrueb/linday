import { test } from "bun:test";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { boardItem, DAY } from "../board/testBoard";
import { TaskPageNoDeps } from "./TaskPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("scene: the icon button that goes back is named Back", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TaskPageNoDeps, { id: "t", today: DAY });
      s.loaded("task", Option.some({ task: { ...boardItem("t", 1).task, title: "Write report" }, days: [], entries: [] })).loaded(
        "link",
        Option.none(),
      );
      s.click(HtmlLocator.role("button", { name: "Back" })).expectExact(Router.Back);
      s.resolve(Router.Back, "navigated");
    }),
  ));
