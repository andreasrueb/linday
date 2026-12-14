import { test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { PlanningPageNoDeps } from "../pages/PlanningPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** A Wednesday; the balance starts on Monday. No schedule is saved, so each weekday has 8 hours. */
const WEDNESDAY = "2026-11-04";
const hours = (day: string, hours: number) => ({ day, trackedMs: hours * 3_600_000, everhourSeconds: null });

test("scene: the week line adds up the days of this week that are over, and the balance beside it adds today's correction", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(PlanningPageNoDeps, { today: WEDNESDAY });
      s.loaded("planning", [])
        .loaded("keys", new Map())
        .loaded("schedules", [])
        .loaded("timeOff", [])
        .loaded("balance", {
          start: { firstDay: "2026-11-02", openingMinutes: 0, note: null },
          // Two hours agreed with HR today.
          corrections: [{ id: "c", day: WEDNESDAY, minutes: 120, note: "Agreed with HR" }],
          checkedDays: [],
          // Monday 8h and Tuesday 9h are over; today's first hour is not counted yet.
          worked: [hours("2026-11-02", 8), hours("2026-11-03", 9), hours(WEDNESDAY, 1)],
          everhour: false,
          everhourTimeOff: false,
          everhourRuns: [],
        })
        .expect(Locator.text("This week +1h so far · 17h of 16h"))
        .toExist()
        // +1h through yesterday, and today's +2h.
        .expect(HtmlLocator.role("link", { name: "Balance +3h" }))
        .toExist();
    }),
  ));
