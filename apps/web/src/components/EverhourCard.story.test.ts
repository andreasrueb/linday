import { expect, test } from "bun:test";
import * as Component from "effect/ui/Component";
import * as Story from "effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { EverhourTimerNotStopped } from "@/integrations/everhour/model";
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
      s.send(EverhourConnectedMessage.ClickedDisconnect()).expectNone();
      s.send(EverhourConnectedMessage.ClickedConfirmDisconnect()).expectExact(DisconnectEverhour);
      s.fail(DisconnectEverhour, new EverhourTimerNotStopped({ message })).expectNone();
      const refused = s.model.notDisconnected;
      s.send(EverhourConnectedMessage.ClickedDisconnectAnyway()).expectExact(DisconnectEverhourAnyway);
      s.resolve(DisconnectEverhourAnyway, Component.noop);
      expect({ refused, after: s.model.notDisconnected }).toEqual({ refused: message, after: null });
    }),
  ));

test("story: Disconnect asks first; staying connected changes nothing, and only the confirmation disconnects", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(EverhourConnectedNoDeps, { connection });
      s.send(EverhourConnectedMessage.ClickedDisconnect()).expectNone();
      const asked = s.model.confirming;
      s.send(EverhourConnectedMessage.RequestedCloseConfirm()).expectNone();
      const stayed = s.model.confirming;
      s.send(EverhourConnectedMessage.ClickedDisconnect()).expectNone();
      // The write is EverhourConnected's own, so it starts although the dialog closes with it.
      s.send(EverhourConnectedMessage.ClickedConfirmDisconnect()).expectExact(DisconnectEverhour);
      const closed = s.model.confirming;
      s.resolve(DisconnectEverhour, Component.noop);
      expect({ asked, stayed, closed }).toEqual({ asked: true, stayed: false, closed: false });
    }),
  ));
