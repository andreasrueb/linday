import { test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as Locator from "@effect/ui/testing/Locator";
import * as TestHost from "@effect/ui/testing/TestHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AutomaticBackups } from "@/data/backups";
import { Commands } from "@/data/Commands";
import { SecretVault } from "@/data/secrets";
import { testLayer } from "@/data/testing";
import { EverhourApi } from "@/integrations/everhour/EverhourApi";
import { EverhourSync } from "@/integrations/everhour/EverhourSync";
import { LinearApi } from "@/integrations/linear/LinearApi";
import { LinearSync } from "@/integrations/linear/LinearSync";
import { GetLinearConnection, SyncLinear } from "../io/linear";
import { StartDay } from "../io/tasks";
import { AppNoDeps, ReadToday } from "./App";
import { AppRoute } from "./routes";

/** A database that opens, but whose first write dies (a disk I/O error, a broken row). */
const dyingCommands = Layer.succeed(
  Commands,
  Commands.of({
    execute: Effect.fn("DyingCommands.execute")(function* () {
      return yield* Effect.die(new Error("disk I/O error"));
    }),
    executeAll: Effect.fn("DyingCommands.executeAll")(function* () {
      return yield* Effect.die(new Error("disk I/O error"));
    }),
  }),
);

/** The root over the test database, as `App` provides it over the browser's, with the day change dying. */
const AppOverTestData = AppNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      StartDay.layer.pipe(Layer.provide(dyingCommands)),
      ReadToday.layer,
      SyncLinear.layer,
      GetLinearConnection.layer,
    ),
  ),
);

test("play: a day change that dies at startup shows why, with Retry, instead of the framework's fallback", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AppOverTestData, { route: AppRoute.Today() });
      yield* play.expect(Locator.text("Your data could not be loaded.")).toHaveCount(1);
      yield* play
        .expect(
          Locator.text(
            "Something went wrong while opening your data. Retry; if it keeps failing, close this tab and open Linday again.",
          ),
        )
        .toHaveCount(1);
      yield* play.expect(Locator.text("Error: disk I/O error")).toHaveCount(1);
      yield* play.expect(HtmlLocator.role("button", { name: "Retry" })).toHaveCount(1);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(LinearSync.layer, EverhourSync.layer).pipe(
          Layer.provideMerge(testLayer()),
          Layer.provide(Layer.mergeAll(LinearApi.live, EverhourApi.live, SecretVault.plain)),
          Layer.merge(
            Layer.mergeAll(TestHost.layer(), Router.memory({ routes: AppRoute, url: "/today" }), AutomaticBackups.none),
          ),
        ),
      ),
      Effect.scoped,
    ),
  ));
