import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import { CommandRejected } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { localTimeToMs } from "@/lib/time";
import { DAY } from "../board/testBoard";
import { AddTimeEntry, RunCommand } from "../io/tasks";
import { TimeEntryListMessage, TimeEntryListNoDeps } from "./TimeEntryList";

/** Runs a scoped test body: a Story's end check runs when its scope closes. */
const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const zone = DateTime.zoneMakeLocal();
const at = (time: string) => localTimeToMs(DAY, time, zone);

const list = Story.make(TimeEntryListNoDeps, { taskId: "t", day: DAY, entries: [], runningSinceMs: null });

const open = { id: 1, saving: false, error: null };

test("story: a new entry is added on the list's day; a refusal keeps the typed times and says why", () =>
  run(
    Effect.gen(function* () {
      const s = yield* list;
      s.send(TimeEntryListMessage.ClickedToggle())
        .send(TimeEntryListMessage.ClickedAddEntry())
        .send(TimeEntryListMessage.ChangedField({ field: "start", value: "11:30" }))
        .send(TimeEntryListMessage.ChangedField({ field: "end", value: "11:45" }))
        .send(TimeEntryListMessage.ClickedSave())
        .expectExact(AddTimeEntry);
      expect(s.pending[0]?.command.args).toEqual({
        taskId: "t",
        time: { _tag: "Interval", startedAtMs: at("11:30"), endedAtMs: at("11:45") },
      });
      s.fail(AddTimeEntry, new CommandRejected({ reason: { _tag: "TimeOverlap" } }));
      expect(s.current.model.editor).toEqual({
        _tag: "Adding",
        ...open,
        start: "11:30",
        end: "11:45",
        error: "This overlaps time already recorded.",
      });

      s.send(TimeEntryListMessage.ChangedField({ field: "start", value: "9:00" }))
        .send(TimeEntryListMessage.ChangedField({ field: "end", value: "9:30" }))
        .send(TimeEntryListMessage.ClickedSave())
        .resolve(AddTimeEntry, undefined);
      expect(s.current.model.editor).toEqual({ _tag: "Idle" });
    }),
  ));

test("story: a second Save while the first runs sends nothing, so one entry is added", () =>
  run(
    Effect.gen(function* () {
      const s = yield* list;
      s.send(TimeEntryListMessage.ClickedAddEntry())
        .send(TimeEntryListMessage.ChangedField({ field: "start", value: "9:00" }))
        .send(TimeEntryListMessage.ChangedField({ field: "end", value: "9:30" }))
        .send(TimeEntryListMessage.ClickedSave())
        .keepPending(AddTimeEntry)
        .send(TimeEntryListMessage.ClickedSave())
        .expectExact(AddTimeEntry)
        .resolve(AddTimeEntry, undefined);
      expect(s.current.model.editor).toEqual({ _tag: "Idle" });
    }),
  ));

test("story: deleting an entry leaves the entry being added as typed; a refused delete says so apart from it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* list;
      const adding = { _tag: "Adding", ...open, start: "9:00", end: "9:30" };
      s.send(TimeEntryListMessage.ClickedAddEntry())
        .send(TimeEntryListMessage.ChangedField({ field: "start", value: "9:00" }))
        .send(TimeEntryListMessage.ChangedField({ field: "end", value: "9:30" }))
        .send(TimeEntryListMessage.ConfirmedDelete({ entryId: "e1" }))
        .expectExact(RunCommand);
      expect(s.pending[0]?.command.args).toEqual({ command: { _tag: "DeleteTimeEntry", entryId: "e1" } });
      s.resolve(RunCommand, undefined);
      expect(s.current.model.editor).toEqual(adding);

      s.send(TimeEntryListMessage.ConfirmedDelete({ entryId: "e2" })).fail(
        RunCommand,
        new CommandRejected({ reason: { _tag: "EntryNotFound", entryId: "e2" } }),
      );
      expect({ editor: s.current.model.editor, deleteError: s.current.model.deleteError }).toEqual({
        editor: adding,
        deleteError: "This entry no longer exists.",
      });
    }),
  ));
