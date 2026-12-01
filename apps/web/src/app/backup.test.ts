import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { Admin } from "@/data/Admin";
import { AutomaticBackups, BackupFailed } from "@/data/backups";
import { Commands } from "@/data/Commands";
import { runTest, setLocalTime } from "@/data/testing";
import { ensureDailyBackup } from "./backup";

/** A desktop app's backups folder in memory: the days written, and how many writes fail first. */
const fakeFolder = (state: { days: Record<string, string>; failing: number }) =>
  Layer.succeed(
    AutomaticBackups,
    AutomaticBackups.of({
      available: true,
      status: Effect.sync(() => ({ days: Object.keys(state.days).sort().reverse(), lastWrittenAtMs: null })),
      writeDaily: Effect.fn("fake.writeDaily")(function* (day: string, json: string) {
        if (state.failing > 0) {
          state.failing--;
          return yield* new BackupFailed({ message: "disk full" });
        }
        if (day in state.days) return false;
        state.days[day] = json;
        return true;
      }),
      writeBeforeUpgrade: Effect.fn("fake.writeBeforeUpgrade")(function* () {}),
      showFolder: Effect.fn("fake.showFolder")(function* () {}),
    }),
  );

test("today's backup is the manual export's JSON, taken while a timer runs, and restores with the timer; a second run the same day writes nothing", async () => {
  const state = { days: {} as Record<string, string>, failing: 0 };
  const result = await runTest(
    Effect.gen(function* () {
      yield* setLocalTime("2026-12-01T09:00");
      const commands = yield* Commands;
      yield* commands.execute({ _tag: "CreateTask", id: "a", title: "Running during the backup" });
      yield* commands.execute({ _tag: "Start", taskId: "a" });
      yield* setLocalTime("2026-12-01T09:20");
      const first = yield* ensureDailyBackup("2026-12-01");
      const again = yield* ensureDailyBackup("2026-12-01");
      return { first, again };
    }).pipe(Effect.provide(fakeFolder(state))),
  );
  expect(result).toEqual({ first: true, again: false });
  expect(Object.keys(state.days)).toEqual(["2026-12-01"]);

  // Restored on a fresh database, the timer still runs from 09:00.
  const restored = await runTest(
    Effect.gen(function* () {
      const admin = yield* Admin;
      yield* admin.importSnapshot(yield* admin.parseSnapshot(state.days["2026-12-01"]!), { dryRun: false });
      return (yield* admin.exportSnapshot).tasks.map((t) => [t.id, t.title, t.runningSinceMs !== null]);
    }),
  );
  expect(restored).toEqual([["a", "Running during the backup", true]]);
});

test("a failed backup is tried again an hour later", async () => {
  const state = { days: {} as Record<string, string>, failing: 1 };
  const result = await runTest(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(ensureDailyBackup("2026-12-01"));
      yield* TestClock.adjust("59 minutes");
      const before = Object.keys(state.days);
      yield* TestClock.adjust("1 minute");
      return { before, written: yield* Fiber.join(fiber), after: Object.keys(state.days) };
    }).pipe(Effect.provide(fakeFolder(state))),
  );
  expect(result).toEqual({ before: [], written: true, after: ["2026-12-01"] });
});
