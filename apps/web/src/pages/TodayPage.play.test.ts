import { expect, test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "@effect/ui/html/testing/HtmlPlay";
import * as Locator from "@effect/ui/testing/Locator";
import * as TestHost from "@effect/ui/testing/TestHost";
import { evenSchedule } from "@linday/shared";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Commands } from "@/data/Commands";
import { Reads } from "@/data/Reads";
import { countStatements, setLocalTime, testLayer } from "@/data/testing";
import { FROM_DAY_TYPE, TASK_TYPE } from "../board/drop";
import { GetNow } from "../app/clock";
import { GetBoard, MoveOnBoard } from "../io/board";
import { GetLinearKeys } from "../io/linear";
import { GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { CreateTask, GetHasTasks } from "../io/tasks";
import { TodayPageNoDeps } from "./TodayPage";

const DAY = "2026-11-02";
const TodayPageTest = TodayPageNoDeps.pipe(
  Component.provide([
    GetBoard.layer,
    MoveOnBoard.layer,
    GetWorkSchedules.layer,
    GetTimeOff.layer,
    GetNow.layer,
    GetHasTasks.layer,
    CreateTask.layer,
    // No Linear in the test database, and no navigation.
    GetLinearKeys.toLayer(() => Stream.succeed(new Map())),
    Router.Push.toLayer(() => Effect.succeed("navigated" as const)),
  ]),
);
const column = (name: string) => HtmlLocator.role("region", { name });
const card = (title: string) => Locator.text(title);

/** Where task `a` shows on a board value the page received, and whether that value is a patch over the saved one. */
const shownA = (snapshot: unknown) => {
  const { result, patched } = (
    snapshot as {
      "~@effect/ui/Query/Snapshot": {
        result: { value: ReadonlyArray<{ task: { id: string; runningSinceMs: number | null } }> };
        patched: boolean;
      };
    }
  )["~@effect/ui/Query/Snapshot"];
  const a = result.value.find((item) => item.task.id === "a");
  return { place: a === undefined ? "gone" : a.task.runningSinceMs === null ? "todo" : "running", patched };
};

test("play: a drop is shown at once and saved, and the board is read once per write", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* setLocalTime(`${DAY}T09:00`);
      const nine = yield* Clock.currentTimeMillis;
      yield* (yield* Commands).executeAll([
        { _tag: "CreateTask", id: "a", title: "Write the report" },
        { _tag: "CreateTask", id: "b", title: "Call the supplier" },
        { _tag: "Plan", taskId: "a", day: DAY },
        { _tag: "Plan", taskId: "b", day: DAY },
      ]);
      // The one statement a board read is.
      const boardRead = (yield* countStatements((yield* Reads).board(DAY))).statements;
      expect(boardRead).toHaveLength(1);

      const { result: log, statements } = yield* countStatements(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(TodayPageTest, { initialDay: DAY, today: DAY, canCreate: true });
          yield* play.expect(Locator.inside(column("Todo"), card("Write the report"))).toExist();
          yield* play.drop(column("In Progress"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: DAY } });
          yield* play.expect(Locator.inside(column("In Progress"), card("Write the report"))).toExist();
          yield* play.expect(Locator.inside(column("Todo"), HtmlLocator.label("1 task"))).toExist();
          return play.root.log();
        }),
      );

      // Saved: the database has it running.
      const saved = yield* (yield* Reads).board(DAY);
      expect(saved.find((item) => item.task.id === "a")?.task.runningSinceMs).toBe(nine);

      // One read on mount and one after the write; the optimistic patch adds none.
      expect(statements.filter((statement) => statement === boardRead[0])).toHaveLength(2);
      // Shown at once by the patch, never back in Todo, and finally the saved board.
      const shown = log.flatMap((entry) =>
        entry._tag === "QueryChanged" && entry.name === "board" ? [shownA(entry.result)] : [],
      );
      expect(shown[0]).toEqual({ place: "todo", patched: false });
      expect(shown[1]).toEqual({ place: "running", patched: true });
      expect(shown.slice(1).filter(({ place }) => place !== "running")).toEqual([]);
      expect(shown.at(-1)).toEqual({ place: "running", patched: false });
    }).pipe(Effect.provide(Layer.mergeAll(testLayer(), TestHost.layer())), Effect.scoped),
  ));

test("play: a pause is a break, so it shortens what is left of the usual break and the day still ends on time", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      // A Tuesday: 42 hours from 08:00, with a 45 minute break at 12:00.
      const tuesday = "2026-11-24";
      const commands = yield* Commands;
      yield* setLocalTime(`${tuesday}T07:00`);
      yield* commands.executeAll([
        {
          _tag: "SetWorkSchedule",
          schedule: evenSchedule({
            effectiveFrom: "1970-01-01",
            weeklyMinutes: 42 * 60,
            workdays: ["mon", "tue", "wed", "thu", "fri"],
            breakMinutes: 45,
            startMinutes: 8 * 60,
            breakStartMinutes: 12 * 60,
          }),
        },
        { _tag: "CreateTask", id: "a", title: "Check the contract" },
        { _tag: "Plan", taskId: "a", day: tuesday },
      ]);
      // Work from 08:00, a pause from 08:30 to 08:45, and on since.
      yield* setLocalTime(`${tuesday}T08:00`);
      yield* commands.execute({ _tag: "Start", taskId: "a" });
      yield* setLocalTime(`${tuesday}T08:30`);
      yield* commands.execute({ _tag: "Pause", taskId: "a" });
      yield* setLocalTime(`${tuesday}T08:45`);
      yield* commands.execute({ _tag: "Start", taskId: "a" });
      yield* setLocalTime(`${tuesday}T08:55`);

      const play = yield* HtmlPlay.make(TodayPageTest, { initialDay: tuesday, today: tuesday, canCreate: true });
      // 30 of the usual 45 minutes are left: 08:55 plus 7h 44m of work and 30 minutes is 17:09.
      yield* play.expect(Locator.text("40m of 8h 24m · 15m break · done by 17:09")).toExist();
    }).pipe(
      // The page reads the usual start in the local time zone, so the test's clock uses it too.
      Effect.provide(
        Layer.mergeAll(testLayer({ timeZone: DateTime.zoneToString(DateTime.zoneMakeLocal()) }), TestHost.layer()),
      ),
      Effect.scoped,
    ),
  ));
