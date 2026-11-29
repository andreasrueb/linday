import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as TestHost from "@effect/ui/testing/TestHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { testLayer } from "@/data/testing";
import { LabelPicker } from "./LabelPicker";

test("play: a new label's name that exists already gives the task that label", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* Commands).executeAll([
        { _tag: "CreateTask", id: "t", title: "Write the report" },
        { _tag: "CreateLabel", id: "home", name: "Home", color: "#22c55e" },
        { _tag: "CreateLabel", id: "work", name: "Work", color: "#3b82f6" },
        { _tag: "SetLabels", taskId: "t", labelIds: ["home"] },
      ]);
      const home = { id: "home", name: "Home", nameKey: "home", color: "#22c55e" };

      const play = yield* HtmlPlay.make(LabelPicker, { taskId: "t", currentLabels: [home] });
      yield* play.click(HtmlLocator.role("button", { name: "1 label" }));
      const field = HtmlLocator.placeholder("New label...");
      yield* play.type(field, "WORK");
      yield* play.keydown(field, "Enter");

      const task = yield* (yield* Reads).task("t");
      expect(task._tag === "Some" ? task.value.task.labels.map((label) => label.id) : null).toEqual(["home", "work"]);
    }).pipe(Effect.provide(Layer.mergeAll(testLayer(), TestHost.layer())), Effect.scoped),
  ));
