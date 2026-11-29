import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { AddLabelByName } from "../io/tasks";
import { LabelPickerMessage, LabelPickerNoDeps } from "./LabelPicker";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const home = { id: "home", name: "Home", nameKey: "home", color: "#22c55e" };

const picker = Effect.map(Story.make(LabelPickerNoDeps, { taskId: "t", currentLabels: [home] }), (s) =>
  s.loaded("labels", [home]),
);

test("story: a new label is created in the chosen colour and given to the task in one write; the name clears once saved", () =>
  run(
    Effect.gen(function* () {
      const s = yield* picker;
      s.send(LabelPickerMessage.UpdatedName({ name: " Urgent " }))
        .send(LabelPickerMessage.ClickedColor({ color: "#ef4444" }))
        .send(LabelPickerMessage.PressedEnterInName())
        .expectExact(AddLabelByName);
      expect(s.pending[0]?.command.args).toEqual({ taskId: "t", name: "Urgent", color: "#ef4444" });
      expect(s.current.model.name).toBe(" Urgent ");
      s.resolve(AddLabelByName, undefined);
      expect(s.current.model.name).toBe("");
    }),
  ));
