import { expect, test } from "bun:test";
import { evenSchedule, type TimeOffEntry } from "@linday/shared";
import { correctionToSave, startDraftOf, startToSave, unknownWorkdays } from "./balanceForms";

const TODAY = "2026-11-04"; // a Wednesday
const fortyHours = evenSchedule({
  effectiveFrom: "1970-01-01",
  weeklyMinutes: 2400,
  workdays: ["mon", "tue", "wed", "thu", "fri"],
  breakMinutes: 0,
});
const dayOff = (day: string): TimeOffEntry => ({
  sourceId: `off-${day}`,
  startDay: day,
  endDay: day,
  portion: "full",
  minutes: null,
  weekends: "skip",
  kind: "Vacation",
  note: null,
});

test("a saved start opens in the form it was made with and saves back unchanged", () => {
  const fromFirstDay = { firstDay: "2026-10-01", openingMinutes: 0, note: null };
  const fromKnown = { firstDay: "2026-10-01", openingMinutes: -255, note: "HR statement" };
  expect(startDraftOf(fromFirstDay, TODAY, null)).toEqual({
    mode: "firstDay",
    firstDay: "2026-10-01",
    knownDay: "2026-09-30",
    balanceText: "",
    note: "",
  });
  expect(startDraftOf(fromKnown, TODAY, null)).toEqual({
    mode: "known",
    firstDay: "2026-10-01",
    knownDay: "2026-09-30",
    balanceText: "-4h 15m",
    note: "HR statement",
  });
  expect(startToSave(startDraftOf(fromFirstDay, TODAY, null), TODAY)).toEqual({ _tag: "Valid", value: fromFirstDay });
  expect(startToSave(startDraftOf(fromKnown, TODAY, null), TODAY)).toEqual({ _tag: "Valid", value: fromKnown });
});

test("a new start is proposed on the first day linday knows time for, else today", () => {
  expect(startDraftOf(null, TODAY, "2026-10-12")).toEqual({
    mode: "firstDay",
    firstDay: "2026-10-12",
    knownDay: "2026-10-11",
    balanceText: "",
    note: "",
  });
  expect(startDraftOf(null, TODAY, null).firstDay).toBe(TODAY);
});

test("a known balance needs a day that is over and hours; a blank source is saved as none", () => {
  const known = { mode: "known" as const, firstDay: "", knownDay: "2026-11-03", balanceText: "+18h 30m", note: "   " };
  expect(startToSave(known, TODAY)).toEqual({
    _tag: "Valid",
    value: { firstDay: TODAY, openingMinutes: 1110, note: null },
  });
  // Today is not over yet: its balance cannot be known.
  expect(startToSave({ ...known, knownDay: TODAY }, TODAY)).toEqual({
    _tag: "Invalid",
    message: "Enter the day of the balance as a full date.",
  });
  expect(startToSave({ ...known, balanceText: "lots" }, TODAY)).toEqual({
    _tag: "Invalid",
    message: "Enter the balance in hours, e.g. +18h 30m or -4:15.",
  });
  // Starting fresh ignores whatever is still typed in the other fields.
  expect(startToSave({ ...known, mode: "today", knownDay: "" }, TODAY)).toEqual({
    _tag: "Valid",
    value: { firstDay: TODAY, openingMinutes: 0, note: null },
  });
});

test("the days that would count as not worked are the working days before linday knows any time, less days off", () => {
  const unknown = (firstDay: string | null, knownFrom: string | null, timeOff: ReadonlyArray<TimeOffEntry> = []) =>
    unknownWorkdays({ firstDay, knownFrom, today: TODAY, versions: [fortyHours], timeOff });
  // Mon 26 Oct to Fri 30 Oct; the weekend and the first known day (Mon 2 Nov) are not among them.
  expect(unknown("2026-10-26", "2026-11-02")).toEqual({ days: 5, minutes: 2400 });
  expect(unknown("2026-10-26", "2026-11-02", [dayOff("2026-10-28")])).toEqual({ days: 4, minutes: 1920 });
  // Nothing known yet: every working day before today, not today itself.
  expect(unknown("2026-11-02", null)).toEqual({ days: 2, minutes: 960 });
  // Time known only from a later day: the count still stops at today.
  expect(unknown("2026-11-02", "2026-11-09")).toEqual({ days: 2, minutes: 960 });
  // A half typed date counts nothing.
  expect(unknown(null, "2026-11-02")).toEqual({ days: 0, minutes: 0 });
});

test("a correction needs a full date, hours that move the balance, and a reason", () => {
  expect(correctionToSave({ day: "2026-03-31", hours: "-20h", note: " Paid out " })).toEqual({
    _tag: "Valid",
    value: { day: "2026-03-31", minutes: -1200, note: "Paid out" },
  });
  expect(correctionToSave({ day: "2026-03-31", hours: "0h", note: "Nothing" })).toEqual({
    _tag: "Invalid",
    message: "Enter the hours to add or take off, e.g. -20h or +1h 30m.",
  });
  expect(correctionToSave({ day: "2026-03-31", hours: "+2h", note: "  " })).toEqual({
    _tag: "Invalid",
    message: "Say why, e.g. \"Paid out with the March salary\".",
  });
  expect(correctionToSave({ day: "0002-03-31", hours: "+2h", note: "HR" })).toEqual({
    _tag: "Invalid",
    message: "Enter the day as a full date.",
  });
});
