import { test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { HoldModal } from "../ui/holdModal";
import { BalanceChipNoDeps } from "./BalanceChip";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** A Tuesday; the balance starts on Monday, which had 6 of its 8 hours. */
const TUESDAY = "2026-11-03";
const balance = {
  start: { firstDay: "2026-11-02", openingMinutes: 0, note: null },
  corrections: [],
  checkedDays: [],
  worked: [
    { day: "2026-11-02", trackedMs: 6 * 3_600_000, everhourSeconds: null },
    { day: TUESDAY, trackedMs: 3_600_000, everhourSeconds: null },
  ],
  everhour: false,
  everhourTimeOff: false,
  everhourRuns: [],
};

test("scene: the balance chip adds today's closed hours and the running timer to the balance through yesterday", () =>
  run(
    Effect.gen(function* () {
      // An hour tracked today and 90 minutes running, against today's 8 hours.
      const s = yield* HtmlScene.make(BalanceChipNoDeps, { today: TUESDAY, targetMinutes: 480, runningMinutes: 90 });
      // Opened: the scene does not run the Popover's update, so the chip starts open.
      s.given({ open: true }, { balance, schedules: [], timeOff: [] })
        // Open, it holds the page's shortcuts off.
        .expectMount(HoldModal())
        .expect(HtmlLocator.role("button", { name: "Balance −2h" }))
        .toExist()
        .expect(Locator.text("−2h", { exact: true }))
        .toExist()
        .expect(Locator.text("−5h 30m", { exact: true }))
        .toExist()
        .expect(Locator.text("−7h 30m", { exact: true }))
        .toExist()
        // Short today too, so once today's hours are done the balance is where it was.
        .expect(Locator.inside(HtmlLocator.role("dialog"), Locator.text("When today's hours are done")))
        .toExist();
    }),
  ));
