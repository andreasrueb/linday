import { expect, test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "effect/ui/html/testing/HtmlPlay";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { SecretVault } from "@/data/secrets";
import { testLayer } from "@/data/testing";
import { EverhourApi } from "@/integrations/everhour/EverhourApi";
import { EverhourSync } from "@/integrations/everhour/EverhourSync";
import {
  LinearApi,
  LinearError,
  type LinearKey,
  type LinearStartedState,
  type LinearTeam,
} from "@/integrations/linear/LinearApi";
import { LinearSync } from "@/integrations/linear/LinearSync";
import { LinearCard } from "./LinearCard";

const TEAM: LinearTeam = { id: "eng", key: "ENG", name: "Engineering" };
const OPS: LinearTeam = { id: "ops", key: "OPS", name: "Operations" };
const TEAM_ROW = HtmlLocator.role("checkbox", { name: /Engineering/ });

/** ENG works in two started states, OPS in Linear's default one. */
const STARTED: ReadonlyArray<LinearStartedState> = [
  { id: "eng-dev", teamId: "eng", name: "In Progress", position: 1 },
  { id: "eng-review", teamId: "eng", name: "Code Review", position: 2 },
  { id: "eng-testing", teamId: "eng", name: "Testing", position: 3 },
  { id: "ops-dev", teamId: "ops", name: "In Progress", position: 1 },
];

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
        return [TEAM, OPS];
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
      startedStates: Effect.fn("fake.startedStates")(function* (_key: LinearKey, teamIds: ReadonlyArray<string>) {
        return STARTED.filter((state) => teamIds.includes(state.teamId));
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
const withCard = (linear: { down: boolean; asked: number }, body: (play: CardPlay) => Effect.Effect<void, unknown, LinearSync>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* LinearSync).connect("lin_api_key");
      const play = yield* showCard;
      yield* play.expect(Locator.text("Linear is not available (503).")).toHaveCount(1);
      expect(linear.asked).toBe(1);
      // Nothing asks Linear again on its own.
      linear.down = false;
      yield* play.expect(TEAM_ROW).toHaveCount(0);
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
      yield* play.expect(TEAM_ROW).toHaveCount(1);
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
      yield* play.expect(TEAM_ROW).toHaveCount(1);
      expect(linear.asked).toBe(2);
      yield* play.click(HtmlLocator.role("button", { name: "Sync now" }));
      yield* play.expect(TEAM_ROW).toHaveCount(1);
      expect(linear.asked).toBe(2);
    }),
  );
});

test("play: each team shows where work ends; a choice is saved, and one pointing to a gone state shows as automatic", () => {
  const linear = { down: true, asked: 0 };
  return withCard(linear, (play) =>
    Effect.gen(function* () {
      yield* play.click(HtmlLocator.role("button", { name: "Retry" }));
      const eng = HtmlLocator.label("Work ends in ENG");
      const ops = HtmlLocator.label("Work ends in OPS");
      yield* play.expect(eng).toHaveValue("automatic");
      yield* play.expect(Locator.text("Automatic (Testing)")).toHaveCount(1);
      yield* play.expect(Locator.text("Automatic (no state)")).toHaveCount(1);
      yield* play.expect(Locator.text("A task is done when its issue reaches Testing or a later state.")).toHaveCount(1);
      yield* play.expect(Locator.text("A task is done when its issue is completed or canceled.")).toHaveCount(1);

      yield* play.change(eng, "eng-review");
      yield* play.expect(Locator.text("A task is done when its issue reaches Code Review or a later state.")).toHaveCount(1);
      const sync = yield* LinearSync;
      yield* play.expect(eng).toHaveValue("eng-review");
      expect(Option.map(yield* sync.connection, (c) => c.handOff)).toEqual(Option.some({ eng: { stateId: "eng-review" } }));

      yield* play.change(eng, "automatic");
      yield* play.change(ops, "none");
      yield* play.expect(ops).toHaveValue("none");
      expect(Option.map(yield* sync.connection, (c) => c.handOff)).toEqual(Option.some({ ops: "none" }));

      // A state removed in Linear after it was chosen: the sync treats the team as automatic, and so does the card.
      yield* sync.setHandOff("eng", { stateId: "eng-removed" });
      yield* play.expect(eng).toHaveValue("automatic");
      yield* play.expect(Locator.text("A task is done when its issue reaches Testing or a later state.")).toHaveCount(1);
    }),
  );
});

test("play: what a point is worth is saved per team as typed, an unreadable one is refused, and an empty field ends the rule", () => {
  const linear = { down: true, asked: 0 };
  return withCard(linear, (play) =>
    Effect.gen(function* () {
      yield* play.click(HtmlLocator.role("button", { name: "Retry" }));
      const sync = yield* LinearSync;
      const rules = Effect.map(sync.connection, (connection) => Option.map(connection, (c) => c.pointMinutes));
      const eng = HtmlLocator.label("One point in ENG");
      yield* play.expect(eng).toHaveValue("");
      yield* play.expect(Locator.text("Estimates in Linear are not used.")).toHaveCount(2);

      yield* play.change(eng, "1.5");
      yield* play.expect(Locator.text("An issue estimated at 3 points gets 4h 30m.")).toHaveCount(1);
      yield* play.expect(eng).toHaveValue("1h 30m");
      expect(yield* rules).toEqual(Option.some({ eng: 90 }));

      // Half typed is not refused: only a field left with something unreadable is.
      yield* play.type(eng, "1.");
      yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

      // Not a duration: said so, the field keeps what was typed and the saved rule stays.
      yield* play.change(eng, "two");
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Enter hours or minutes, such as 2h, 1h 30m or 45m.");
      yield* play.expect(eng).toHaveValue("two");
      expect(yield* rules).toEqual(Option.some({ eng: 90 }));
      // Typed over, it is no longer said.
      yield* play.type(eng, "tw");
      yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

      yield* play.change(eng, "");
      yield* play.expect(Locator.text("Estimates in Linear are not used.")).toHaveCount(2);
      expect(yield* rules).toEqual(Option.some({}));
    }),
  );
});
