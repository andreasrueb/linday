import { type BalanceStart, targetMinutesOn, type TimeOffEntry, type WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import { formatBalance, parseBalance, typedDay } from "./balance";
import { addDays } from "./time";

/**
 * The forms of the overtime balance, without the UI: where it starts (one of
 * three ways) and a correction. Each turns what is typed into what is saved,
 * or into the message that says what to fix.
 */

/** At 0 on a first day, at a balance known on a day, or at 0 today. */
export const BalanceStartMode = Schema.Literals(["firstDay", "known", "today"]);
export type BalanceStartMode = typeof BalanceStartMode.Type;

/** The start form as typed: date fields hold text until it is a full date. */
export const BalanceStartDraft = Schema.Struct({
  mode: BalanceStartMode,
  firstDay: Schema.String,
  knownDay: Schema.String,
  balanceText: Schema.String,
  note: Schema.String,
});
export type BalanceStartDraft = typeof BalanceStartDraft.Type;

export type FormResult<A> = { readonly _tag: "Valid"; readonly value: A } | { readonly _tag: "Invalid"; readonly message: string };

/** The form's start as it was saved, or a guess for a new one: the first day linday knows time for, else today. */
export const startDraftOf = (start: BalanceStart | null, today: string, knownFrom: string | null): BalanceStartDraft => {
  if (start === null) {
    const firstDay = knownFrom ?? today;
    return { mode: "firstDay", firstDay, knownDay: addDays(firstDay, -1), balanceText: "", note: "" };
  }
  if (start.openingMinutes === 0 && start.note === null) {
    return { mode: "firstDay", firstDay: start.firstDay, knownDay: addDays(start.firstDay, -1), balanceText: "", note: "" };
  }
  return {
    mode: "known",
    firstDay: start.firstDay,
    knownDay: addDays(start.firstDay, -1),
    balanceText: formatBalance(start.openingMinutes).replace("−", "-"),
    note: start.note ?? "",
  };
};

/**
 * The first day counted: the typed first day, the day after the known
 * balance, or today. Null while the date it comes from is not a full date.
 */
export const draftFirstDay = (draft: BalanceStartDraft, today: string): string | null => {
  switch (draft.mode) {
    case "firstDay":
      return typedDay(draft.firstDay, today);
    case "known": {
      const knownDay = typedDay(draft.knownDay, addDays(today, -1));
      return knownDay === null ? null : addDays(knownDay, 1);
    }
    case "today":
      return today;
  }
};

/**
 * The working days from `firstDay` up to the first day linday knows time for
 * (or today), with their target minutes: they would count as not worked.
 */
export const unknownWorkdays = (input: {
  readonly firstDay: string | null;
  readonly knownFrom: string | null;
  readonly today: string;
  readonly versions: ReadonlyArray<WorkSchedule>;
  readonly timeOff: ReadonlyArray<TimeOffEntry>;
}): { readonly days: number; readonly minutes: number } => {
  const { knownFrom, today } = input;
  const end = knownFrom === null ? today : knownFrom < today ? knownFrom : today;
  let days = 0;
  let minutes = 0;
  for (let day = input.firstDay ?? end; day < end; day = addDays(day, 1)) {
    const target = targetMinutesOn(input.versions, day, input.timeOff);
    if (target > 0) {
      days++;
      minutes += target;
    }
  }
  return { days, minutes };
};

/** The start to save, or what to fix first. */
export const startToSave = (draft: BalanceStartDraft, today: string): FormResult<BalanceStart> => {
  const firstDay = draftFirstDay(draft, today);
  if (firstDay === null) {
    return {
      _tag: "Invalid",
      message: draft.mode === "known" ? "Enter the day of the balance as a full date." : "Enter the first day as a full date.",
    };
  }
  if (draft.mode !== "known") return { _tag: "Valid", value: { firstDay, openingMinutes: 0, note: null } };
  const minutes = parseBalance(draft.balanceText);
  if (minutes === null) return { _tag: "Invalid", message: "Enter the balance in hours, e.g. +18h 30m or -4:15." };
  const note = draft.note.trim();
  return { _tag: "Valid", value: { firstDay, openingMinutes: minutes, note: note === "" ? null : note } };
};

/** A correction as typed: its day, the hours (signed) and why. */
export interface CorrectionDraft {
  readonly day: string;
  readonly hours: string;
  readonly note: string;
}

/** The correction to save, or what to fix first. A correction has a day, moves the balance and says why. */
export const correctionToSave = (
  draft: CorrectionDraft,
): FormResult<{ readonly day: string; readonly minutes: number; readonly note: string }> => {
  const day = typedDay(draft.day, "9999-12-31");
  if (day === null) return { _tag: "Invalid", message: "Enter the day as a full date." };
  const minutes = parseBalance(draft.hours);
  if (minutes === null || minutes === 0) {
    return { _tag: "Invalid", message: "Enter the hours to add or take off, e.g. -20h or +1h 30m." };
  }
  const note = draft.note.trim();
  if (note === "") return { _tag: "Invalid", message: "Say why, e.g. \"Paid out with the March salary\"." };
  return { _tag: "Valid", value: { day, minutes, note } };
};
