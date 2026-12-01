import { expect, test } from "bun:test";
import * as Router from "@effect/ui/Router";
import { nothingOwned } from "@linday/shared";
import * as Html from "@effect/ui/html/Html";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as TestHost from "@effect/ui/testing/TestHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { IntegrationHooks } from "@/data/integrations";
import { Reads } from "@/data/Reads";
import { SecretVault } from "@/data/secrets";
import { setLocalTime, testLayer } from "@/data/testing";
import { LinearApi } from "@/integrations/linear/LinearApi";
import { LinearSync } from "@/integrations/linear/LinearSync";
import { DAY } from "../board/testBoard";
import { AppRoute } from "../app/routes";
import { CommandPalette } from "./CommandPalette";

/** Focus and scrolling do nothing on the test host. */
const NoElements = Layer.succeed(Html.Host, {
  focus: () => {},
  blur: () => {},
  scrollIntoView: () => {},
  measure: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 }),
  select: () => {},
  requestSubmit: () => false,
  showPicker: () => false,
});

/** Integration hooks that take a second inside every command's transaction, as a write on a busy disk can. */
const slowHooks = IntegrationHooks.of({
  ownership: Effect.fn("SlowHooks.ownership")(function* () {
    return nothingOwned;
  }),
  onChange: Effect.fn("SlowHooks.onChange")(function* () {
    yield* Effect.sleep("1 second");
  }),
});

/** The test database with Linear's services, never asked (nothing is connected), and no navigation. */
const layer = LinearSync.layer.pipe(
  Layer.provide([LinearApi.live, SecretVault.plain]),
  Layer.provideMerge(testLayer({ hooks: Layer.succeed(IntegrationHooks, slowHooks) })),
  Layer.merge(
    Layer.mergeAll(
      TestHost.layer(),
      NoElements,
      Router.Push.toLayer(() => Effect.succeed("navigated" as const)),
    ),
  ),
);

test("play: a task created in the palette is saved although Escape closes the palette while the write runs", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* setLocalTime(`${DAY}T09:00`);
      const play = yield* HtmlPlay.make(CommandPalette, { today: DAY, route: AppRoute.Today(), canCreate: true });
      const field = HtmlLocator.role("combobox");
      yield* play.keydown("document", "c");
      yield* play.type(field, "Call the supplier");
      // Enter creates it in the backlog; Escape closes the palette while the transaction waits on the test clock.
      yield* play.keydown(field, "Enter");
      yield* play.keydown(field, "Escape");
      yield* play.expect(field).toHaveCount(0);

      yield* TestClock.adjust("1 second");
      const backlog = yield* (yield* Reads).backlog(DAY);
      expect(backlog.map((task) => task.title)).toEqual(["Call the supplier"]);
    }).pipe(Effect.provide(layer), Effect.scoped),
  ));
