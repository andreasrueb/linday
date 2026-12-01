import { expect, test } from "bun:test";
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
import { LinearApi, LinearError, type LinearTeam } from "@/integrations/linear/LinearApi";
import { LinearSync } from "@/integrations/linear/LinearSync";
import { LinearCard } from "./LinearCard";

const TEAM: LinearTeam = { id: "eng", key: "ENG", name: "Engineering" };

/** Linear, whose team list is down while `down` holds; it counts how often it was asked. */
const fakeLinear = (state: { down: boolean; asked: number }) => {
  const unavailable = new LinearError({ reason: "unavailable", message: "Linear is not available (503)." });
  return Layer.succeed(
    LinearApi,
    LinearApi.of({
      viewer: Effect.fn("fake.viewer")(function* () {
        return { id: "me", name: "Test User", organizationName: "Acme" };
      }),
      teams: Effect.fn("fake.teams")(function* () {
        state.asked += 1;
        if (state.down) return yield* unavailable;
        return [TEAM];
      }),
      candidates: Effect.fn("fake.candidates")(function* () {
        return [];
      }),
      issues: Effect.fn("fake.issues")(function* () {
        return [];
      }),
      issuesByKey: Effect.fn("fake.issuesByKey")(function* () {
        return [];
      }),
      startedStates: Effect.fn("fake.startedStates")(function* () {
        return [];
      }),
    }),
  );
};

const showCard = HtmlPlay.make(LinearCard, {});
type CardPlay = Effect.Success<typeof showCard>;

/**
 * Connects Linear through `linear`, whose teams fail to load at first, and shows the card on the test database;
 * then Linear is back and `body` runs.
 */
const withCard = (linear: { down: boolean; asked: number }, body: (play: CardPlay) => Effect.Effect<void, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* LinearSync).connect("lin_api_key");
      const play = yield* showCard;
      yield* play.expect(Locator.text("Linear is not available (503).")).toHaveCount(1);
      expect(linear.asked).toBe(1);
      // Nothing asks Linear again on its own.
      linear.down = false;
      yield* play.expect(Locator.text("Engineering")).toHaveCount(0);
      yield* body(play);
    }).pipe(
      Effect.provide(
        // Everhour for the connect form shown until the connection is read; never asked.
        Layer.mergeAll(LinearSync.layer, EverhourSync.layer).pipe(
          Layer.provideMerge(testLayer()),
          Layer.provide(Layer.mergeAll(fakeLinear(linear), EverhourApi.live, SecretVault.plain)),
          Layer.merge(TestHost.layer()),
        ),
      ),
      Effect.scoped,
    ),
  );

test("play: teams that failed to load come back with Retry", () => {
  const linear = { down: true, asked: 0 };
  return withCard(linear, (play) =>
    Effect.gen(function* () {
      yield* play.click(HtmlLocator.role("button", { name: "Retry" }));
      yield* play.expect(Locator.text("Engineering")).toHaveCount(1);
      yield* play.expect(Locator.text("Linear is not available (503).")).toHaveCount(0);
      expect(linear.asked).toBe(2);
    }),
  );
});

test("play: Sync now asks for the teams again only while they failed to load", () => {
  const linear = { down: true, asked: 0 };
  return withCard(linear, (play) =>
    Effect.gen(function* () {
      yield* play.click(HtmlLocator.role("button", { name: "Sync now" }));
      yield* play.expect(Locator.text("Engineering")).toHaveCount(1);
      expect(linear.asked).toBe(2);
      yield* play.click(HtmlLocator.role("button", { name: "Sync now" }));
      yield* play.expect(Locator.text("Engineering")).toHaveCount(1);
      expect(linear.asked).toBe(2);
    }),
  );
});
