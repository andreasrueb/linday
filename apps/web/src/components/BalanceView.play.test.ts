import { test } from "bun:test";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as Locator from "@effect/ui/testing/Locator";
import * as TestHost from "@effect/ui/testing/TestHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SecretVault } from "@/data/secrets";
import { testLayer } from "@/data/testing";
import { EverhourApi } from "@/integrations/everhour/EverhourApi";
import { EverhourSync } from "@/integrations/everhour/EverhourSync";
import { BalanceView } from "./BalanceView";

/** A Monday and the Tuesday after it. No schedule is saved, so each weekday has 8 hours. */
const MONDAY = "2026-11-02";
const TUESDAY = "2026-11-03";

/** The test database under the view's own Layers. Everhour is not connected and nothing navigates. */
const services = EverhourSync.layer.pipe(
  Layer.provideMerge(testLayer()),
  Layer.provide(Layer.mergeAll(EverhourApi.live, SecretVault.plain)),
  Layer.merge(
    Layer.mergeAll(
      TestHost.layer(),
      Router.Push.toLayer(() => Effect.succeed("navigated" as const)),
    ),
  ),
);

const balance = HtmlLocator.label("Balance");
const withoutTime = HtmlLocator.role("list", { name: "Days without time" });

// `today` is a prop: the app mounts the page again when the day changes, so each day is its own Play.
// That only yesterday and earlier count is `balanceOf`'s rule, tested in `lib/balance.test.ts`.
test("play: a balance started today counts nothing yet; the next day counts Monday, and a day said to be right leaves the list", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const monday = yield* HtmlPlay.make(BalanceView, { today: MONDAY });
          yield* monday.click(HtmlLocator.role("radio", { name: /^Start fresh today/ }));
          yield* monday.click(HtmlLocator.role("button", { name: "Start balance" }));
          // Saved and read again: the form gives way to the balance.
          yield* monday.expect(balance).toHaveText("0heven");
        }),
      );

      const tuesday = yield* HtmlPlay.make(BalanceView, { today: TUESDAY });
      yield* tuesday.expect(balance).toHaveText("−8hshort");
      yield* tuesday.expect(Locator.inside(withoutTime, Locator.text("Yesterday counts as −8h"))).toExist();
      yield* tuesday.click(Locator.inside(withoutTime, HtmlLocator.role("button", { name: "It's right" })));
      // Checked and read again: the day leaves the list and still counts as short.
      yield* tuesday.expect(withoutTime).toBeAbsent();
      yield* tuesday.expect(balance).toHaveText("−8hshort");
    }).pipe(Effect.provide(services), Effect.scoped),
  ));

test("play: a day without time is entered as a day off from the warning in one step, and the balance counts it as no hours", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const monday = yield* HtmlPlay.make(BalanceView, { today: MONDAY });
          yield* monday.click(HtmlLocator.role("radio", { name: /^Start fresh today/ }));
          yield* monday.click(HtmlLocator.role("button", { name: "Start balance" }));
          yield* monday.expect(balance).toHaveText("0heven");
        }),
      );

      const tuesday = yield* HtmlPlay.make(BalanceView, { today: TUESDAY });
      yield* tuesday.expect(balance).toHaveText("−8hshort");
      yield* tuesday.click(HtmlLocator.role("button", { name: "Enter time off on Yesterday" }));
      yield* tuesday.type(HtmlLocator.label("Name"), "Public holiday");
      yield* tuesday.click(HtmlLocator.role("button", { name: "Save" }));
      // Saved and read again: Monday has no hours to work, so it neither counts short nor needs a look.
      yield* tuesday.expect(balance).toHaveText("0heven");
      yield* tuesday.expect(withoutTime).toBeAbsent();
    }).pipe(Effect.provide(services), Effect.scoped),
  ));
