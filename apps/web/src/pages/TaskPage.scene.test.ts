import { test } from "bun:test";
import * as Router from "effect/ui/Router";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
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

const linked = Option.some({
  state: "linked" as const,
  remote: {
    identifier: "ENG-7",
    url: "https://linear.app/acme/issue/ENG-7",
    title: "Deploy to staging",
    description: null,
    stateName: "In Progress",
    phase: "open" as const,
    estimate: null,
    labels: [],
  },
});

const DESCRIPTION = "# Goal\n\nRuns on [staging](https://staging.example.com), **today**.";

test("scene: a Linear issue's description is drawn as Markdown to read, the user's own stays text to edit", () =>
  run(
    Effect.gen(function* () {
      const task = { ...boardItem("t", 1).task, title: "Deploy to staging", description: DESCRIPTION };
      const s = yield* HtmlScene.make(TaskPageNoDeps, { id: "t", today: DAY });
      s.loaded("task", Option.some({ task, days: [], entries: [] })).loaded("link", linked);
      const description = HtmlLocator.role("region", { name: "Description" });
      s.expect(description).toHaveText("GoalRuns on staging, today.");
      s.expect(HtmlLocator.role("heading", { name: "Goal" })).toExist();
      s.expect(HtmlLocator.role("link", { name: "staging" })).toHaveAttribute("href", "https://staging.example.com");
      s.expect(HtmlLocator.placeholder("Add a description...")).toBeAbsent();

      // The same text on a task of the user's own: the field to edit, with the text as typed.
      const own = yield* HtmlScene.make(TaskPageNoDeps, { id: "t", today: DAY });
      own.loaded("task", Option.some({ task, days: [], entries: [] })).loaded("link", Option.none());
      own.expect(HtmlLocator.placeholder("Add a description...")).toHaveValue(DESCRIPTION);
      own.expect(description).toBeAbsent();
    }),
  ));
