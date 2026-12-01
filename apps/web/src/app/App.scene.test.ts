import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StartDay } from "../io/tasks";
import { App, openElsewhereText } from "./App";
import { ReloadPage } from "./reload";
import { AppRoute } from "./routes";

class DatabaseLocked extends Data.TaggedError("DatabaseLocked")<{ readonly message: string }> {}

test("scene: a database that cannot be opened (a second tab) shows why, with Retry, instead of a blank window", () => {
  // `start`, without the end check: the day never starts, as the Commands waiting for the data's Layer never run.
  const s = HtmlScene.start(App, { route: AppRoute.Today() });
  s.keepPending(StartDay).layerFailed(
    AsyncResult.failure(Cause.fail(new DatabaseLocked({ message: "the database is open elsewhere" }))),
  );
  s.expect(Locator.text("Your data could not be loaded.")).toExist();
  s.expect(
    Locator.text(
      "Linday may already be open in another tab or window of this browser. Close it, then retry. (DatabaseLocked: the database is open elsewhere)",
    ),
  ).toExist();
  s.click(HtmlLocator.role("button", { name: "Retry" })).expectExact(StartDay, ReloadPage);
});

test("the load failure names the other window or copy in the desktop app, and the other tab in a browser", () => {
  expect([openElsewhereText(true), openElsewhereText(false)]).toEqual([
    "Linday may already be open in another window or another copy of the app. Close it, then retry.",
    "Linday may already be open in another tab or window of this browser. Close it, then retry.",
  ]);
});
