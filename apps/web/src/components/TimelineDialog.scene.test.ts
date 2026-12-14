import { expect, test } from "bun:test";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DAY } from "../board/testBoard";
import { TimelineDialog } from "./TimelineDialog";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("scene: Previous day, Next day, and Today buttons change the displayed day", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimelineDialog, { initialDay: DAY, today: DAY });
      s.expect(HtmlLocator.role("button", { name: "Today" })).toExist();
      s.click(HtmlLocator.role("button", { name: "Previous day" }));
      s.expect(HtmlLocator.role("button", { name: "Yesterday" })).toExist();
      s.click(HtmlLocator.role("button", { name: "Next day" }));
      s.expect(HtmlLocator.role("button", { name: "Today" })).toExist();
      s.click(HtmlLocator.role("button", { name: "Previous day" }));
      s.click(HtmlLocator.role("button", { name: "Yesterday" }));
      s.expect(HtmlLocator.role("button", { name: "Today" })).toExist();
      expect(true).toBe(true);
    }),
  ));
