import { expect, test } from "bun:test";
import * as Component from "@effect/ui/Component";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { EverhourImportRefused, type EverhourImport, type ImportPreview } from "@/integrations/everhour/model";
import { BeginEverhourImport, CancelEverhourImport, ImportEverhourMonth, PreviewEverhourImport } from "../io/everhour";
import { EverhourImportDialogMessage, EverhourImportDialogNoDeps } from "./EverhourImportDialog";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const LAST_DAY = "2026-10-29";

const preview: ImportPreview = {
  from: "2026-08-01",
  to: LAST_DAY,
  days: 40,
  seconds: 300 * 3600,
  entries: 120,
  newTasks: 2,
  skippedDays: [],
  withoutTaskSeconds: 0,
  tasks: [],
};

const months = [
  { from: "2026-08-01", to: "2026-08-31" },
  { from: "2026-09-01", to: "2026-09-30" },
  { from: "2026-10-01", to: LAST_DAY },
];

const row = (monthsDone: number, state: EverhourImport["state"] = "running"): EverhourImport => ({
  id: "i1",
  fromDay: "2026-08-01",
  toDay: LAST_DAY,
  startedAtMs: 0,
  finishedAtMs: null,
  state,
  monthsTotal: 3,
  monthsDone,
  days: monthsDone * 13,
  entries: monthsDone * 40,
  seconds: monthsDone * 100 * 3600,
  tasksMade: 1,
});

/** The dialog after a preview of `preview`. */
const previewed = Effect.gen(function* () {
  const s = yield* Story.make(EverhourImportDialogNoDeps, { lastDay: LAST_DAY });
  s.send(EverhourImportDialogMessage.UpdatedFrom({ from: "2026-08-01" }))
    .send(EverhourImportDialogMessage.ClickedPreview())
    .expectExact(PreviewEverhourImport);
  const asked = s.pending[0]?.command.args;
  s.resolve(PreviewEverhourImport, preview);
  return { s, asked };
});

test("story: the preview is asked for the first day picked, and Import then writes the months one after another", () =>
  run(
    Effect.gen(function* () {
      const { s, asked } = yield* previewed;
      const before = s.model.step;
      s.send(EverhourImportDialogMessage.ClickedImport()).expectExact(BeginEverhourImport);
      const begun = s.pending[0]?.command.args;
      s.resolve(BeginEverhourImport, { id: "i1", months }).expectExact(ImportEverhourMonth);
      const first = s.pending[0]?.command.args;
      s.resolve(ImportEverhourMonth, row(1)).expectExact(ImportEverhourMonth);
      s.resolve(ImportEverhourMonth, row(2)).expectExact(ImportEverhourMonth);
      s.resolve(ImportEverhourMonth, row(3, "done")).expectNone();
      expect({ asked, before, begun, first, step: s.model.step, done: s.model.row?.monthsDone }).toEqual({
        asked: { from: "2026-08-01" },
        before: "preview",
        begun: { from: "2026-08-01" },
        first: { importId: "i1" },
        step: "finished",
        done: 3,
      });
    }),
  ));

test("story: Stop lets the month being written finish, starts no other, and marks the import stopped", () =>
  run(
    Effect.gen(function* () {
      const { s } = yield* previewed;
      s.send(EverhourImportDialogMessage.ClickedImport());
      s.resolve(BeginEverhourImport, { id: "i1", months }).keepPending(ImportEverhourMonth);
      s.send(EverhourImportDialogMessage.ClickedStop());
      const stopping = s.model.stopping;
      s.resolve(ImportEverhourMonth, row(1)).expectExact(CancelEverhourImport);
      const cancelled = s.pending[0]?.command.args;
      s.resolve(CancelEverhourImport, Component.noop);
      expect({ stopping, cancelled, step: s.model.step, done: s.model.row?.monthsDone }).toEqual({
        stopping: true,
        cancelled: { importId: "i1" },
        step: "finished",
        done: 1,
      });
    }),
  ));

test("story: a month that fails ends the import with why, and changing the first day drops an old preview", () =>
  run(
    Effect.gen(function* () {
      const { s } = yield* previewed;
      s.send(EverhourImportDialogMessage.UpdatedFrom({ from: "2026-09-01" })).expectNone();
      const changed = { step: s.model.step, preview: s.model.preview };
      // Import does nothing without a preview of the day now picked.
      s.send(EverhourImportDialogMessage.ClickedImport()).expectNone();
      s.send(EverhourImportDialogMessage.ClickedPreview()).expectExact(PreviewEverhourImport);
      s.resolve(PreviewEverhourImport, { ...preview, from: "2026-09-01" });
      s.send(EverhourImportDialogMessage.ClickedImport()).expectExact(BeginEverhourImport);
      s.resolve(BeginEverhourImport, { id: "i1", months: months.slice(1) });
      s.fail(
        ImportEverhourMonth,
        new EverhourImportRefused({ message: "Linday refused the change (TimeOverlap)." }),
      ).expectNone();
      expect({ changed, step: s.model.step, error: s.model.error }).toEqual({
        changed: { step: "pick", preview: null },
        step: "finished",
        error: "Linday refused the change (TimeOverlap).",
      });
    }),
  ));
