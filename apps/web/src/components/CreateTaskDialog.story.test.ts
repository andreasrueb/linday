import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import { evenSchedule } from "@linday/shared";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { DAY } from "../board/testBoard";
import { CreateTaskDialogEvents, CreateTaskDialogMessage, CreateTaskDialogNoDeps } from "./CreateTaskDialog";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

test("story: a blank title creates nothing; a task is sent trimmed, without a blank description, and 1d is a working day", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(CreateTaskDialogNoDeps, { today: DAY });
      // 30 hours over five days: a working day is 6 hours, not the default 8.
      s.loaded("schedules", [
        evenSchedule({
          effectiveFrom: "2026-01-01",
          weeklyMinutes: 1800,
          workdays: ["mon", "tue", "wed", "thu", "fri"],
          breakMinutes: 30,
        }),
      ]);

      s.send(CreateTaskDialogMessage.UpdatedTitle({ title: "   " })).send(CreateTaskDialogMessage.PressedCreateShortcut());
      expect(s.current.emitted).toEqual([]);

      s.send(CreateTaskDialogMessage.UpdatedTitle({ title: "  Write the report " }))
        .send(CreateTaskDialogMessage.UpdatedDescription({ description: "  \n " }))
        .send(CreateTaskDialogMessage.PickedEstimate({ label: "1d" }))
        .send(CreateTaskDialogMessage.ClickedCreate())
        .emitted(CreateTaskDialogEvents.Submitted({ title: "Write the report", estimateMinutes: 360 }));
    }),
  ));
