import { expect, test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { EverhourTimerNotStopped } from "@/integrations/everhour/EverhourSync";
import { DisconnectEverhour, DisconnectEverhourAnyway } from "../io/everhour";
import { EverhourConnectedMessage, EverhourConnectedNoDeps } from "./EverhourCard";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const connection = {
  userId: 7,
  userName: "Test User",
  teamName: "Acme",
  lastSyncAtMs: null,
  lastError: null,
};

test("story: a disconnect that could not stop Everhour's timer says so and offers to disconnect anyway", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(EverhourConnectedNoDeps, { connection });
      const message = "Everhour's timer could not be stopped, so Everhour stays connected.";
      s.send(EverhourConnectedMessage.ClickedDisconnect()).expectExact(DisconnectEverhour);
      s.fail(DisconnectEverhour, new EverhourTimerNotStopped({ message })).expectNone();
      const refused = s.model.notDisconnected;
      s.send(EverhourConnectedMessage.ClickedDisconnectAnyway()).expectExact(DisconnectEverhourAnyway);
      s.resolve(DisconnectEverhourAnyway, Component.noop);
      expect({ refused, after: s.model.notDisconnected }).toEqual({ refused: message, after: null });
    }),
  ));
