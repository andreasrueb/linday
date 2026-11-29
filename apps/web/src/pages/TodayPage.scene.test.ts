import { expect, test } from "bun:test";
import * as Router from "@effect/ui/Router";
import * as HtmlLocator from "@effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "@effect/ui/html/testing/HtmlScene";
import * as Locator from "@effect/ui/testing/Locator";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { BoardItem } from "@/data/Reads";
import { FROM_DAY_TYPE, TASK_TYPE } from "../board/drop";
import { MoveOnBoard } from "../io/board";
import { board, DAY, NINE, TOMORROW, tomorrowsBoard } from "../board/testBoard";
import { AppRoute } from "../app/routes";
import { HoldModal } from "../ui/holdModal";
import { TodayPageNoDeps } from "./TodayPage";

/** Runs a scoped test body: a Scene's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const column = (name: string) => HtmlLocator.role("region", { name });
const dayName = (name: string) => HtmlLocator.role("button", { name });

/** The page on `initialDay`'s board, loaded at 09:00 with `items` and the Linear key ENG-7 for task a. */
const page = (initialDay: string, items: ReadonlyArray<BoardItem>) =>
  Effect.map(HtmlScene.make(TodayPageNoDeps, { initialDay, today: DAY }), (s) =>
    s
      .loaded("board", items)
      .loaded("keys", new Map([["a", "ENG-7"]]))
      .loaded("schedules", [])
      .loaded("timeOff", [])
      .loaded("now", NINE + 90_000),
  );

const boardArgs = (s: { readonly queryInfo: ReadonlyArray<{ readonly name: string; readonly args: unknown }> }) =>
  s.queryInfo.find((info) => info.name === "board")?.args;

test("scene: each card shows in its column with its key, a drop below the middle of another moves it below, and a click opens it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      s.expect(Locator.inside(column("Todo"), HtmlLocator.label("2 tasks")))
        .toExist()
        .expect(Locator.inside(column("Todo"), Locator.text("ENG-7")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), Locator.text("Task r")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), HtmlLocator.label("in progress")))
        .toExist()
        .expect(Locator.inside(column("In Progress"), Locator.text("1m", { exact: true })))
        .toExist()
        .expect(Locator.inside(column("Done"), Locator.text("Task d")))
        .toExist()
        .expect(Locator.text("1/4 done"))
        .toExist();

      // Dragged from this board, dropped below the middle of b: a goes after b.
      // A move is made at the time last read.
      s.loaded("now", NINE + 120_000);
      s.drop(Locator.text("Task b"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: DAY }, y: 30, height: 40 }).expectExact(
        MoveOnBoard,
      );
      expect(s.pending[0]?.command.args).toEqual({
        day: DAY,
        commands: [{ _tag: "Reorder", taskId: "a", day: DAY, placement: { afterTaskId: "b" } }],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined);

      s.click(Locator.text("Task d")).expectExact(Router.Push);
      expect(s.pending[0]?.command.args).toEqual({ route: AppRoute.Task({ params: { id: "d" } }) });
      s.resolve(Router.Push, "navigated");
    }),
  ));

test("scene: the arrows step through days, the board is read and moved on the day shown, and its name goes back to today", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      s.click(HtmlLocator.role("button", { name: "Next day" }));
      expect(boardArgs(s)).toEqual({ day: TOMORROW });
      // Not today's cards under tomorrow's name while tomorrow is read.
      s.expect(Locator.text("Loading...")).toExist();

      s.loaded("board", tomorrowsBoard).loaded("now", NINE + 120_000).expect(dayName("Tomorrow")).toExist();
      s.drop(column("Done"), { data: { [TASK_TYPE]: "a", [FROM_DAY_TYPE]: TOMORROW } }).expectExact(MoveOnBoard);
      expect(s.pending[0]?.command.args).toEqual({
        day: TOMORROW,
        commands: [
          { _tag: "Finish", taskId: "a" },
          { _tag: "Reorder", taskId: "a", day: TOMORROW, placement: { afterTaskId: null } },
        ],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined);

      s.click(dayName("Tomorrow"));
      expect(boardArgs(s)).toEqual({ day: DAY });
      s.loaded("board", board).loaded("now", NINE + 121_000).expect(dayName("Today")).toExist();
      s.click(HtmlLocator.role("button", { name: "Previous day" })).loaded("board", []).loaded("now", NINE + 180_000);
      s.expect(dayName("Yesterday")).toExist();
    }),
  ));

test("scene: starting work on another day's board asks first, says which day, and Cancel leaves the card", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(TOMORROW, tomorrowsBoard);
      const dialog = HtmlLocator.role("dialog", { name: "Start now" });
      // The question holds the page's shortcuts off until it is answered.
      s.drop(column("In Progress"), { data: { [TASK_TYPE]: "new" } })
        .expectNone()
        .expectMount(HoldModal());
      s.expect(
        Locator.inside(
          dialog,
          Locator.text(
            "This board is for tomorrow (future). Starting work tracks time from now and puts the task on today's board.",
          ),
        ),
      ).toExist();

      s.click(HtmlLocator.role("button", { name: "Cancel" })).expectNone();
      s.expect(dialog).toBeAbsent();

      s.loaded("now", NINE + 120_000);
      s.drop(column("In Progress"), { data: { [TASK_TYPE]: "new" } })
        .expectMount(HoldModal())
        .click(HtmlLocator.role("button", { name: "Start now" }))
        .expectExact(MoveOnBoard);
      expect(s.pending[0]?.command.args).toEqual({
        day: TOMORROW,
        commands: [
          { _tag: "Plan", taskId: "new", day: TOMORROW, placement: { afterTaskId: null } },
          { _tag: "Start", taskId: "new" },
        ],
        nowMs: NINE + 120_000,
      });
      s.resolve(MoveOnBoard, undefined).expect(dialog).toBeAbsent();
    }),
  ));
