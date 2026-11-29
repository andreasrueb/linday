import { expect, test } from "bun:test";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as TestHost from "@effect/ui/testing/TestHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { setLocalTime, testLayer } from "@/data/testing";
import { localTimeToMs } from "@/lib/time";
import { DAY } from "../board/testBoard";
import { TimeEntryList } from "./TimeEntryList";

/** The list reads typed times in the local zone, so the database uses the same one. */
const zone = DateTime.zoneMakeLocal();
const at = (time: string): number => {
  const ms = localTimeToMs(DAY, time, zone);
  if (ms === null) throw new Error(`not a time: ${time}`);
  return ms;
};

const start = HtmlLocator.role("textbox", { name: "Start" });
const end = HtmlLocator.role("textbox", { name: "End" });
const add = HtmlLocator.role("button", { name: "Add" });

test("play: an entry inside recorded time is refused with its reason and keeps what was typed; one outside it is saved", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* setLocalTime(`${DAY}T12:00`);
      yield* (yield* Commands).executeAll([
        { _tag: "CreateTask", id: "t", title: "Review the offer" },
        {
          _tag: "AddTimeEntry",
          id: "e1",
          taskId: "t",
          time: { _tag: "Interval", startedAtMs: at("11:00"), endedAtMs: at("12:00") },
        },
      ]);
      const reads = yield* Reads;
      const entriesOf = Effect.map(reads.task("t"), (task) => Option.getOrThrow(task).entries);

      const play = yield* HtmlPlay.make(TimeEntryList, {
        taskId: "t",
        day: DAY,
        entries: yield* entriesOf,
        runningSinceMs: null,
      });
      // The test host joins the two spans without the space a browser puts between flex items.
      yield* play.click(HtmlLocator.role("button", { name: /^1h ?\(1 entry\)$/ }));
      yield* play.click(HtmlLocator.role("button", { name: "Add entry" }));
      yield* play.type(start, "11:30");
      yield* play.expect(add).toBeDisabled();
      yield* play.type(end, "11:45");
      yield* play.click(add);
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("This overlaps time already recorded.");
      yield* play.expect(start).toHaveValue("11:30");
      yield* play.expect(end).toHaveValue("11:45");

      yield* play.type(start, "9:00");
      yield* play.type(end, "9:30");
      yield* play.click(add);
      yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
      yield* play.expect(HtmlLocator.role("button", { name: "Add entry" })).toExist();
      const saved = (yield* entriesOf).map(({ startedAtMs, endedAtMs }) => ({ startedAtMs, endedAtMs }));
      expect(saved).toEqual([
        { startedAtMs: at("9:00"), endedAtMs: at("9:30") },
        { startedAtMs: at("11:00"), endedAtMs: at("12:00") },
      ]);
    }).pipe(Effect.provide(Layer.mergeAll(testLayer({ timeZone: zone.id }), TestHost.layer())), Effect.scoped),
  ));
