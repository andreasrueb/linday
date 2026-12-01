import { test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { RestartFailed, RestartToUpdate } from "../io/updates";
import { UpdateNoticeMessage, UpdateNoticeNoDeps } from "./UpdateNotice";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const notice = HtmlLocator.role("status", { name: "Update" });
const restart = HtmlLocator.role("button", { name: "Restart now" });

test("scene: a downloaded update is offered with Restart now, which the app is asked for once", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(UpdateNoticeNoDeps, {});
      s.loaded("running", null);
      s.expect(notice).toBeAbsent();

      s.subscription("updates", UpdateNoticeMessage.DownloadedUpdate({ version: "0.3.0" }));
      s.expect(notice).toHaveText("Linday 0.3.0 is ready.Restart now");

      // A second click while the app quits asks nothing more.
      s.click(restart).expectExact(RestartToUpdate);
      s.expect(restart).toBeDisabled();
      s.fail(RestartToUpdate, new RestartFailed({ message: "Linday could not restart. Quit it to install the update." }));
      s.expect(HtmlLocator.role("alert")).toHaveText("Linday could not restart. Quit it to install the update.");
      s.click(restart).expectExact(RestartToUpdate).resolve(RestartToUpdate, Component.noop);
    }),
  ));

test("scene: while a timer runs the notice says it keeps running through the restart", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(UpdateNoticeNoDeps, {});
      s.loaded("running", { taskId: "t1", title: "Write the report", runningSinceMs: 0 });
      s.subscription("updates", UpdateNoticeMessage.DownloadedUpdate({ version: "0.3.0" }));
      s.expect(notice).toHaveText("Linday 0.3.0 is ready. Your timer keeps running through the restart.Restart now");
    }),
  ));
