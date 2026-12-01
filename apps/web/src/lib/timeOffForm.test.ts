import { expect, test } from "bun:test";
import { OWN_TIME_OFF, type TimeOff } from "@linday/shared";
import { describePortion, newTimeOffDraft, timeOffDraftOf, timeOffToSave } from "./timeOffForm";

const draft = newTimeOffDraft("2026-12-24");

test("an empty last day is the first, and the name is trimmed", () => {
  expect(timeOffToSave({ ...draft, lastDay: "", kind: "  Public holiday " })).toEqual({
    _tag: "Valid",
    value: { startDay: "2026-12-24", endDay: "2026-12-24", portion: "full", minutes: null, kind: "Public holiday" },
  });
});

test("hours are read as typed hours, and only by the hour", () => {
  expect([
    timeOffToSave({ ...draft, portion: "hours", hours: "2:30" }),
    timeOffToSave({ ...draft, portion: "half", hours: "2:30" }),
  ]).toEqual([
    { _tag: "Valid", value: { startDay: "2026-12-24", endDay: "2026-12-24", portion: "hours", minutes: 150, kind: "" } },
    { _tag: "Valid", value: { startDay: "2026-12-24", endDay: "2026-12-24", portion: "half", minutes: null, kind: "" } },
  ]);
});

test("a half-typed date, a reversed range and hours that are none or more than a day say what to fix", () => {
  expect(
    [
      { ...draft, firstDay: "0002-12-24" },
      { ...draft, lastDay: "2026-12" },
      { ...draft, lastDay: "2026-12-23" },
      { ...draft, portion: "hours" as const, hours: "" },
      { ...draft, portion: "hours" as const, hours: "0" },
      { ...draft, portion: "hours" as const, hours: "25h" },
    ].map(timeOffToSave),
  ).toEqual([
    { _tag: "Invalid", message: "Enter the first day as a full date." },
    { _tag: "Invalid", message: "Enter the last day as a full date." },
    { _tag: "Invalid", message: "The last day is before the first." },
    { _tag: "Invalid", message: "Enter the hours off each day, e.g. 2h or 1:30." },
    { _tag: "Invalid", message: "Enter the hours off each day, e.g. 2h or 1:30." },
    { _tag: "Invalid", message: "A day has at most 24 hours to take off." },
  ]);
});

test("a saved entry opens in the form and saves back unchanged", () => {
  const saved: TimeOff = {
    source: OWN_TIME_OFF,
    sourceId: "t1",
    startDay: "2026-12-21",
    endDay: "2026-12-23",
    portion: "hours",
    minutes: 90,
    weekends: "include",
    kind: "Doctor",
    note: null,
  };
  const result = timeOffToSave(timeOffDraftOf(saved));
  expect([result, describePortion(saved)]).toEqual([
    { _tag: "Valid", value: { startDay: "2026-12-21", endDay: "2026-12-23", portion: "hours", minutes: 90, kind: "Doctor" } },
    "1h 30m a day",
  ]);
});
