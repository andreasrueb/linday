import { type TimeOff, TimeOffPortion } from "@linday/shared";
import * as Schema from "effect/Schema";
import { typedDay } from "./balance";
import type { FormResult } from "./balanceForms";
import { formatDate } from "./format";
import { formatHours, parseHours } from "./schedule";

/**
 * The form for time off the user enters, without the UI: what is typed, and
 * what it saves or what to fix first.
 */

/** The form as typed: date fields hold text until it is a full date; an empty last day is the first. */
export const TimeOffDraft = Schema.Struct({
  firstDay: Schema.String,
  lastDay: Schema.String,
  portion: TimeOffPortion,
  /** The hours off each day, for `hours`: "2h", "1:30", "2.5". */
  hours: Schema.String,
  /** What it is called, e.g. "Vacation"; may stay empty. */
  kind: Schema.String,
});
export type TimeOffDraft = typeof TimeOffDraft.Type;

/** A new entry on `day`: a full day, unnamed. */
export const newTimeOffDraft = (day: string): TimeOffDraft => ({
  firstDay: day,
  lastDay: day,
  portion: "full",
  hours: "",
  kind: "",
});

/** What a saved entry opens as in the form. */
export const timeOffDraftOf = (entry: TimeOff): TimeOffDraft => ({
  firstDay: entry.startDay,
  lastDay: entry.endDay,
  portion: entry.portion,
  hours: entry.minutes === null ? "" : formatHours(entry.minutes),
  kind: entry.kind,
});

export interface TimeOffToSave {
  readonly startDay: string;
  readonly endDay: string;
  readonly portion: TimeOffPortion;
  readonly minutes: number | null;
  readonly kind: string;
}

/** The longest time off by the hour on one day. */
const DAY_MINUTES = 1440;

/** The entry to save, or what to fix first. Days already over are fine: the balance follows. */
export const timeOffToSave = (draft: TimeOffDraft): FormResult<TimeOffToSave> => {
  const startDay = typedDay(draft.firstDay, "9999-12-31");
  if (startDay === null) return { _tag: "Invalid", message: "Enter the first day as a full date." };
  const endDay = draft.lastDay.trim() === "" ? startDay : typedDay(draft.lastDay, "9999-12-31");
  if (endDay === null) return { _tag: "Invalid", message: "Enter the last day as a full date." };
  if (endDay < startDay) return { _tag: "Invalid", message: "The last day is before the first." };
  let minutes: number | null = null;
  if (draft.portion === "hours") {
    minutes = parseHours(draft.hours);
    if (minutes === null || minutes === 0) return { _tag: "Invalid", message: "Enter the hours off each day, e.g. 2h or 1:30." };
    if (minutes > DAY_MINUTES) return { _tag: "Invalid", message: "A day has at most 24 hours to take off." };
  }
  return { _tag: "Valid", value: { startDay, endDay, portion: draft.portion, minutes, kind: draft.kind.trim() } };
};

/** The days of an entry: "Fri, Dec 25, 2026" or "Mon, Dec 21, 2026 to Thu, Dec 24, 2026". */
export const describeDays = (entry: TimeOff): string =>
  entry.startDay === entry.endDay ? formatDate(entry.startDay) : `${formatDate(entry.startDay)} to ${formatDate(entry.endDay)}`;

/** How much of each day: "Full day", "Half day", "2h 30m a day" (one day: "2h 30m"). */
export const describePortion = (entry: TimeOff): string =>
  entry.portion === "full"
    ? entry.startDay === entry.endDay
      ? "Full day"
      : "Full days"
    : entry.portion === "half"
      ? entry.startDay === entry.endDay
        ? "Half day"
        : "Half days"
      : `${formatHours(entry.minutes ?? 0)}${entry.startDay === entry.endDay ? "" : " a day"}`;
