import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { SaveCorrection } from "../io/schedule";
import { CorrectionFormEvents, CorrectionFormNoDeps } from "./BalanceCard";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const hours = HtmlLocator.label("Hours");
const save = HtmlLocator.role("button", { name: "Save" });

test("scene: a second submit while a new correction saves sends nothing, so one correction is saved", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CorrectionFormNoDeps, { correction: null, today: "2026-11-24" });
      s.type(hours, "-2h").type(HtmlLocator.label("Reason"), "Paid out").click(save).expectExact(SaveCorrection);
      expect(s.pending[0]?.command.args).toEqual({ day: "2026-11-24", minutes: -120, note: "Paid out" });
      s.keepPending(SaveCorrection)
        .expect(save)
        .toBeDisabled()
        // Enter in a field submits the form without its button.
        .submit(hours)
        .expectExact(SaveCorrection)
        .resolve(SaveCorrection, undefined)
        .emitted(CorrectionFormEvents.Done());
    }),
  ));
