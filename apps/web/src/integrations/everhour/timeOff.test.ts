import { expect, test } from "bun:test";
import * as Option from "effect/Option";
import { ownTimeOff } from "./timeOff";

const ME = 7;

/** A row as Everhour answers it, with the fields linday does not read left in. */
const row = (id: number, userId: number, parts: Record<string, unknown> = {}) => ({
  timeOffDurationType: "days",
  createdBy: 901,
  id,
  user: { id: userId, name: "Someone", email: "someone@example.com", capacity: 151200 },
  timeOffType: { id: 11, name: "Vacation", color: "#1e953c", paid: true },
  type: "time-off",
  startDate: "2026-12-11",
  endDate: "2026-12-11",
  days: 1,
  note: "Vacation",
  createdAt: "2026-11-26 09:19:50",
  includeWeekends: false,
  timeOffPeriod: "full-day",
  status: "approved",
  ...parts,
});

const entry = (sourceId: string, parts: Record<string, unknown> = {}) => ({
  sourceId,
  startDay: "2026-12-11",
  endDay: "2026-12-11",
  portion: "full",
  minutes: null,
  weekends: "skip",
  kind: "Vacation",
  note: "Vacation",
  ...parts,
});

test("only the user's own approved rows are read: full and half days, hours, ranges over weekends", () => {
  const rows = [
    row(1, ME),
    row(2, ME, { startDate: "2026-11-27", endDate: "2026-11-27", timeOffPeriod: "half-of-day" }),
    // By the hour: no period, the amount in seconds.
    row(3, ME, {
      timeOffDurationType: "hours",
      timeOffPeriod: undefined,
      time: 7200,
      timeOffType: { id: 12, name: "Paid leave" },
      note: " Dentist ",
    }),
    row(4, ME, { startDate: "2026-12-24", endDate: "2027-01-04", includeWeekends: true, note: "" }),
    // A colleague's sick day, a colleague's row in a shape never seen, and a request not approved.
    row(5, 902, { timeOffType: { name: "Sick" } }),
    { id: 6, user: { id: 903 }, startDate: 20261211 },
    row(7, ME, { status: "pending" }),
    "not a row",
  ];
  expect(ownTimeOff(rows, ME)).toEqual(
    Option.some([
      entry("1"),
      entry("2", { startDay: "2026-11-27", endDay: "2026-11-27", portion: "half" }),
      entry("3", { portion: "hours", minutes: 120, kind: "Paid leave", note: "Dentist" }),
      entry("4", { startDay: "2026-12-24", endDay: "2027-01-04", weekends: "include", note: null }),
    ]),
  );
});

test("a row of the user's own that cannot be read makes the whole answer unknown, not empty", () => {
  expect([
    ownTimeOff([row(1, ME), row(2, ME, { startDate: "11.12.2026" })], ME),
    ownTimeOff([row(1, ME), row(2, ME, { endDate: undefined })], ME),
    // Nobody's rows: the user has no time off.
    ownTimeOff([row(5, 902)], ME),
  ]).toEqual([Option.none(), Option.none(), Option.some([])]);
});

test("hours that round to nothing take nothing off, and more than a day counts as a day", () => {
  const hours = (id: number, time: number | undefined) => row(id, ME, { timeOffDurationType: "hours", timeOffPeriod: undefined, time });
  expect(ownTimeOff([hours(1, 20), hours(2, undefined), hours(3, 20940), hours(4, 200_000)], ME)).toEqual(
    Option.some([entry("3", { portion: "hours", minutes: 349 }), entry("4", { portion: "hours", minutes: 1440 })]),
  );
});
