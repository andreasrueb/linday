import { test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as Component from "effect/ui/Component";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DisconnectEverhour } from "../io/everhour";
import { EverhourConnectedNoDeps } from "./EverhourCard";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const connection = { userId: 7, userName: "Test User", teamName: "Acme", lastSyncAtMs: null, lastError: null };

const confirm = HtmlLocator.role("alertdialog", { name: "Disconnect Everhour?" });

test("scene: Disconnect asks first and says what changes; only the dialog's Disconnect disconnects", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(EverhourConnectedNoDeps, { connection });
      s.expect(confirm)
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Disconnect" }))
        // Asks only: no command runs.
        .expectHandled()
        .expect(confirm)
        .toExist()
        .expect(Locator.text("not Everhour's day totals", { exact: false }))
        .toExist()
        .expect(Locator.text("stays on past days and is removed from today on", { exact: false }))
        .toExist()
        .click(Locator.inside(confirm, HtmlLocator.role("button", { name: "Disconnect" })))
        .expectExact(DisconnectEverhour)
        .resolve(DisconnectEverhour, Component.noop)
        .expect(confirm)
        .toBeAbsent();
    }),
  ));
