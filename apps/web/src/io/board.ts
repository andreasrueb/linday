import * as Command from "@effect/ui/Command";
import * as Query from "@effect/ui/Query";
import { CommandRejected, Command as LindayCommand } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BoardItem, PlanItem } from "@/data/Reads";
import type { TableName } from "@/data/schema";
import { Commands, Reads } from "@/data/services";
import { projectBoard } from "@/lib/boardProjection";
import { addDays } from "@/lib/time";
import { liveRead, liveReadAcrossPatch } from "./live";

/** What a day's board is read from. */
export const BOARD_TABLES: ReadonlyArray<TableName> = [
  "tasks",
  "task_days",
  "time_entries",
  "task_transitions",
  "task_labels",
  "labels",
];

/** A day's board as saved, in board order, with each task's time on that day. */
export class GetBoard extends Query.StreamService<GetBoard>()("data/GetBoard", {
  args: { day: Schema.String },
  success: Schema.Array(BoardItem),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveReadAcrossPatch(
        BOARD_TABLES,
        ({ day }: { readonly day: string }) => day,
        ({ day }) => reads.board(day),
      );
    }),
  );
}

/** Number of days the planning view shows, starting today. */
export const PLANNING_DAYS = 10;

/** The boards of the `PLANNING_DAYS` days starting at `from`, by day and board order. */
export class GetPlanning extends Query.StreamService<GetPlanning>()("data/GetPlanning", {
  args: { from: Schema.String },
  success: Schema.Array(PlanItem),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(BOARD_TABLES, ({ from }: { readonly from: string }) =>
        reads.planning(from, addDays(from, PLANNING_DAYS - 1)),
      );
    }),
  );
}

const localZone = DateTime.zoneMakeLocal();

/**
 * Runs commands dropped on `day`'s board as one (if one is refused, none is
 * written), and shows the board as `decide` says it will look until the saved
 * board arrives. `nowMs` is when the move was made, read with `ReadClock`.
 * Shared by the board and the backlog drawer, so each maps its result with
 * `Command.match`.
 */
export class MoveOnBoard extends Command.Service<MoveOnBoard>()("data/MoveOnBoard", {
  args: { day: Schema.String, commands: Schema.Array(LindayCommand), nowMs: Schema.Number },
  success: Schema.Void,
  error: CommandRejected,
  optimistic: ({ day, commands, nowMs }) => [
    GetBoard.patch({ day }, (items) => projectBoard(items, commands, day, nowMs, localZone)),
  ],
}) {
  static readonly layer = this.toLayer(
    Commands.useSync(
      (service) =>
        ({ commands }: { readonly commands: ReadonlyArray<LindayCommand> }) =>
          Effect.asVoid(service.executeAll(commands)),
    ),
  );
}
