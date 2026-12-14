import { expect, test } from "bun:test";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Story from "effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { DayStat } from "@/data/Reads";
import { DAY, TOMORROW } from "../board/testBoard";
import { DaysTimelineMessage, DaysTimelineNoDeps } from "./ReviewPage";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const stat = (day: string, plannedTasks = 1): DayStat => ({
  day,
  plannedTasks,
  plannedMinutes: 0,
  workedTasks: 0,
  trackedMs: 0,
  completedTasks: 0,
});
const YESTERDAY = "2026-11-01";

test("story: today's day opens and is scrolled to once read; a later read keeps the day the user opened", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(DaysTimelineNoDeps, { today: DAY });
      s.loaded("schedules", []).loaded("timeOff", []);
      s.loaded("stats", { days: [stat(YESTERDAY), stat(DAY)], running: null }).expectExact(HtmlCommand.ScrollIntoView);
      s.resolve(HtmlCommand.ScrollIntoView, { found: true });
      expect(s.current.model.expanded).toBe(DAY);

      s.send(DaysTimelineMessage.ClickedDay({ day: YESTERDAY }));
      // A write re-reads the days: nothing moves and yesterday stays open.
      s.loaded("stats", { days: [stat(YESTERDAY), stat(DAY, 2), stat(TOMORROW)], running: null }).expectNone();
      expect(s.current.model.expanded).toBe(YESTERDAY);
    }),
  ));

test("story: today's day opens when it first appears, if no other day is open, also without data of its own", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(DaysTimelineNoDeps, { today: DAY });
      s.loaded("schedules", []).loaded("timeOff", []);
      // Only a later day has data, so today is not listed.
      s.loaded("stats", { days: [stat(TOMORROW)], running: null }).expectExact(HtmlCommand.ScrollIntoView);
      s.resolve(HtmlCommand.ScrollIntoView, { found: false });
      expect(s.current.model.expanded).toBe(null);

      // Time added to yesterday while the review is open: today is listed from then on, empty.
      s.loaded("stats", { days: [stat(YESTERDAY), stat(TOMORROW)], running: null }).expectNone();
      expect(s.current.model.expanded).toBe(DAY);
    }),
  ));
