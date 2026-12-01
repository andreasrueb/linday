import { test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { BalanceViewNoDeps } from "./BalanceView";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** A Monday with no time at all, seen on the Tuesday after it: Monday is a working day without time. */
const MONDAY = "2026-11-02";
const TUESDAY = "2026-11-03";

const warningWith = (everhour: boolean) =>
  Effect.map(HtmlScene.make(BalanceViewNoDeps, { today: TUESDAY }), (s) =>
    s
      .loaded("balance", {
        start: { firstDay: MONDAY, openingMinutes: 0, note: null },
        corrections: [],
        checkedDays: [],
        worked: [],
        everhour,
        everhourRuns: [],
      })
      .loaded("schedules", [])
      .loaded("timeOff", [])
      .loaded("running", null),
  );

const days = HtmlLocator.role("list", { name: "Days without time" });
const dayOff = HtmlLocator.role("button", { name: "Enter time off on Yesterday" });

test("scene: a working day without time asks after Everhour while it is connected, and offers a day off only without it", () =>
  run(
    Effect.gen(function* () {
      const alone = yield* warningWith(false);
      alone
        .expect(days)
        .toExist()
        .expect(Locator.text("Time not tracked, or a day off?"))
        .toExist()
        .expect(Locator.text("Everhour", { exact: false }))
        .toBeAbsent()
        .expect(dayOff)
        .toExist();
    }),
  ).then(() =>
    run(
      Effect.gen(function* () {
        const connected = yield* warningWith(true);
        // Entered here too, Everhour's time off for the day would count twice.
        connected
          .expect(Locator.text("A holiday or sick day missing in Everhour?"))
          .toExist()
          .expect(dayOff)
          .toBeAbsent()
          .expect(HtmlLocator.role("button", { name: "It's right" }))
          .toExist();
      }),
    ),
  ));
