import * as Command from "@effect/ui/Command";
import * as Query from "@effect/ui/Query";
import { BalanceMinutes, CommandRejected, Day, TimeOff, WorkSchedule } from "@linday/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Commands, Reads } from "@/data/services";
import { liveRead } from "./live";
import { BalanceData } from "@/data/Reads";

/** Every version of the work schedule, earliest first; empty while the default applies. */
export class GetWorkSchedules extends Query.StreamService<GetWorkSchedules>()("data/GetWorkSchedules", {
  success: Schema.Array(WorkSchedule),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["work_schedules"], () => reads.workSchedules);
    }),
  );
}

/** Every saved time off, of any source, earliest first. */
export class GetTimeOff extends Query.StreamService<GetTimeOff>()("data/GetTimeOff", {
  success: Schema.Array(TimeOff),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(["time_off"], () => reads.timeOff);
    }),
  );
}

/** What the balance is computed from, besides the schedule and time off. */
export class GetBalance extends Query.StreamService<GetBalance>()("data/GetBalance", { success: BalanceData }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* Reads;
      return yield* liveRead(
        [
          "balance_start",
          "balance_corrections",
          "balance_checked_days",
          "time_entries",
          "everhour_days",
          "integration_connections",
        ],
        () => reads.balance,
      );
    }),
  );
}

/** Saves a balance correction; a new one (without `id`) gets its id here. */
export class SaveCorrection extends Command.Service<SaveCorrection>()("data/SaveCorrection", {
  args: { id: Schema.optional(Schema.String), day: Day, minutes: BalanceMinutes, note: Schema.String },
  success: Schema.Void,
  error: CommandRejected,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const commands = yield* Commands;
      const random = yield* SecureRandom.SecureRandom;
      return Effect.fn("SaveCorrection")(function* (input: {
        readonly id?: string | undefined;
        readonly day: string;
        readonly minutes: number;
        readonly note: string;
      }) {
        const id = input.id ?? (yield* random.uuidV4());
        yield* commands.execute({
          _tag: "SaveBalanceCorrection",
          correction: { id, day: input.day, minutes: input.minutes, note: input.note },
        });
      });
    }),
  );
}
