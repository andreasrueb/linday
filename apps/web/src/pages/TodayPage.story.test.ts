import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { MoveOnBoard } from "../io/board";
import { EVERY_MINUTE } from "@/lib/tick";
import { board, boardItem, DAY, NINE, tomorrowsBoard } from "../board/testBoard";
import { TodayPageMessage, TodayPageNoDeps } from "./TodayPage";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

/** The page on `initialDay`'s board, loaded at 09:00 with `items`. */
const page = (initialDay: string, items: typeof board) =>
  Effect.map(Story.make(TodayPageNoDeps, { initialDay, today: DAY, canCreate: true }), (s) =>
    s
      .loaded("board", items)
      .loaded("keys", new Map())
      .loaded("schedules", [])
      .loaded("timeOff", [])
      .loaded("now", NINE),
  );

test("story: a backlog task dropped on In Progress moves with the time of the drop, and a refusal is shown", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, board);
      s.loaded("now", NINE + 60_000);
      s.send(TodayPageMessage.DroppedOnColumn({ taskId: "new", from: null, column: "inProgress" })).expectExact(
        MoveOnBoard,
      );
      expect(s.pending[0]?.command.args).toEqual({
        day: DAY,
        commands: [
          { _tag: "Plan", taskId: "new", day: DAY, placement: { afterTaskId: "r" } },
          { _tag: "Start", taskId: "new" },
        ],
        nowMs: NINE + 60_000,
      });

      s.fail(MoveOnBoard, new CommandRejected({ reason: { _tag: "ClockMovedBackwards" } }));
      expect(s.model.error).toBe("The clock is behind time already recorded.");
    }),
  ));

test("story: the time is read as a running card's time changes, else by the minute", () =>
  run(
    Effect.gen(function* () {
      const s = yield* page(DAY, [boardItem("a", 1)]);
      const nowArgs = () => s.queryInfo.find((query) => query.name === "now")?.args;
      expect(nowArgs()).toEqual(EVERY_MINUTE);

      // Task r runs since 09:00.
      s.loaded("board", board);
      expect(nowArgs()).toEqual({ since: NINE });

      s.loaded("now", NINE + 1_000).send(TodayPageMessage.ClickedNextDay()).loaded("board", tomorrowsBoard);
      expect(nowArgs()).toEqual(EVERY_MINUTE);
      s.loaded("now", NINE + 60_000);
    }),
  ));
