import {
  type Command,
  Day,
  DEFAULT_WORK_SCHEDULE,
  evenSchedule,
  isEvenSchedule,
  minutesOn,
  sameSchedule,
  scheduleOn,
  scheduleProblem,
  targetMinutesOn,
  WEEKDAYS,
  type Weekday,
  weekdayOf,
  weeklyMinutesOf,
  workdayMinutesOf,
  workdaysOf,
  type TimeOff,
  WorkSchedule,
} from "@linday/shared";
import * as Schema from "effect/Schema";
import { formatDate } from "./format";
import { parseDuration } from "./palette";
import { addDays } from "./time";

/* What the work schedule form computes from typed text, and how a schedule reads. */

/** How long a working day is on `day` under the saved versions, which an estimate of "1d" stands for. */
export const workdayMinutesOn = (versions: ReadonlyArray<WorkSchedule>, day: string): number =>
  workdayMinutesOf(scheduleOn(versions, day));

export const WEEKDAY_LABELS: Readonly<Record<Weekday, string>> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const DAY_MINUTES = 1440;
const WEEK_MINUTES = 7 * DAY_MINUTES;

/**
 * Typed hours as minutes: "42", "8.4", "8,5", "8h", "8h24", "8h 24m", "8:24".
 * A bare number counts as hours. Null for anything else.
 */
export const parseHours = (text: string): number | null => {
  const input = text.trim().toLowerCase();
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,3}):([0-5]\d)$/.exec(input))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = /^(\d{1,3})\s*h\s*([0-5]?\d)\s*(?:m|min)?$/.exec(input))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = /^(\d{1,3}(?:[.,]\d+)?)\s*h?$/.exec(input))) return Math.round(Number(m[1]!.replace(",", ".")) * 60);
  return null;
};

/** A typed share of a full-time week: "80", "80%", "62.5", "62,5". Null for anything else, and for 0. */
export const parsePercent = (text: string): number | null => {
  const m = /^(\d{1,3}(?:[.,]\d{1,3})?)\s*%?$/.exec(text.trim());
  if (m === null) return null;
  const percent = Number(m[1]!.replace(",", "."));
  return percent > 0 ? percent : null;
};

/**
 * The share `minutes` are of `fullTimeMinutes`, e.g. "80" or "62.5". Three
 * decimals are enough to get the same minutes back from it for any week.
 */
const formatPercent = (minutes: number, fullTimeMinutes: number): string =>
  String(Math.round((minutes / fullTimeMinutes) * 100_000) / 1000);

/** A time of day typed as "HH:mm" or "H:mm", in minutes after midnight. Null for anything else. */
export const parseTimeOfDay = (text: string): number | null => {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if (m === null || Number(m[1]) > 23) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

/** Minutes after midnight as "HH:mm", e.g. 480 is "08:00". */
export const formatTimeOfDay = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Minutes as hours, e.g. "42h", "8h 24m", "45m", "0h". */
export const formatHours = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return rest === 0 ? "0h" : `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
};

/** The hours to work in the seven days starting at `monday`, less the time off; a week in which the schedule changes has some of each version. */
export const weekTargetMinutes = (
  versions: ReadonlyArray<WorkSchedule>,
  monday: string,
  timeOff: ReadonlyArray<TimeOff>,
): number => WEEKDAYS.reduce((sum, _weekday, offset) => sum + targetMinutesOn(versions, addDays(monday, offset), timeOff), 0);

/** The first Monday after `day`. */
export const nextMonday = (day: string): string => addDays(day, 7 - WEEKDAYS.indexOf(weekdayOf(day)));

/** "Mon to Fri" for a run of days, otherwise "Mon, Wed, Fri". */
export const describeDays = (days: ReadonlyArray<Weekday>): string => {
  const indexes = WEEKDAYS.flatMap((weekday, index) => (days.includes(weekday) ? [index] : []));
  if (indexes.length === 0) return "no working days";
  const first = indexes[0]!;
  const last = indexes.at(-1)!;
  const isRun = indexes.length > 2 && last - first === indexes.length - 1;
  return isRun
    ? `${WEEKDAY_LABELS[WEEKDAYS[first]!]} to ${WEEKDAY_LABELS[WEEKDAYS[last]!]}`
    : indexes.map((index) => WEEKDAY_LABELS[WEEKDAYS[index]!]).join(", ");
};

/** A schedule in a line: the week, its days, the usual start and the usual break, where set. */
export const describeSchedule = (schedule: WorkSchedule): string => {
  const days = workdaysOf(schedule);
  const weeklyMinutes = weeklyMinutesOf(schedule);
  const share =
    schedule.fullTimeMinutes === null
      ? ""
      : ` (${formatPercent(weeklyMinutes, schedule.fullTimeMinutes)}% of ${formatHours(schedule.fullTimeMinutes)})`;
  const parts = [`${formatHours(weeklyMinutes)} a week${share}`];
  if (days.length === 0) parts.push("no working days");
  if (days.length > 0) {
    // A week that does not divide gives its first days a minute more.
    const shortest = minutesOn(schedule, days.at(-1)!);
    const about = minutesOn(schedule, days[0]!) === shortest ? "" : "about ";
    parts.push(
      isEvenSchedule(schedule)
        ? `${describeDays(days)}, ${about}${formatHours(shortest)} a day`
        : days.map((weekday) => `${WEEKDAY_LABELS[weekday]} ${formatHours(minutesOn(schedule, weekday))}`).join(", "),
    );
  }
  if (schedule.startMinutes !== null) parts.push(`from ${formatTimeOfDay(schedule.startMinutes)}`);
  if (schedule.breakMinutes > 0) {
    const at = schedule.breakStartMinutes === null ? "" : ` at ${formatTimeOfDay(schedule.breakStartMinutes)}`;
    parts.push(`${formatHours(schedule.breakMinutes)} break${at}`);
  }
  return parts.join(" · ");
};

/** The schedule form as typed. */
export const ScheduleDraft = Schema.Struct({
  effectiveFrom: Schema.String,
  weeklyHours: Schema.String,
  workdays: Schema.Array(Schema.Literals(WEEKDAYS)),
  /** Hours typed per day instead of an even split of the week. */
  custom: Schema.Boolean,
  dayHours: Schema.Struct({
    mon: Schema.String,
    tue: Schema.String,
    wed: Schema.String,
    thu: Schema.String,
    fri: Schema.String,
    sat: Schema.String,
    sun: Schema.String,
  }),
  breakText: Schema.String,
  /** When a working day usually starts, "HH:mm"; empty for none. */
  startText: Schema.String,
  /** When the usual break starts, "HH:mm"; empty for none. */
  breakStartText: Schema.String,
  /** The hours as a share of the full-time week, e.g. "80"; empty while the hours are typed as they are. */
  percentText: Schema.String,
  /** The full-time week the share is of, e.g. "42h". Kept while the share is empty, as the week to take it of next. */
  fullTimeText: Schema.String,
});
export type ScheduleDraft = typeof ScheduleDraft.Type;

/**
 * The version being added (`original: null`) or changed in the work schedule
 * form. The earliest version covers every day before the next one, so it has
 * no start day to pick (`fromStart`); `correctPast` says whether a change to
 * the version in force also applies to the days that are over.
 */
export const ScheduleEditing = Schema.Struct({
  original: Schema.NullOr(WorkSchedule),
  fromStart: Schema.Boolean,
  draft: ScheduleDraft,
  correctPast: Schema.Boolean,
});
export type ScheduleEditing = typeof ScheduleEditing.Type;

export const draftOf = (schedule: WorkSchedule): ScheduleDraft => ({
  effectiveFrom: schedule.effectiveFrom,
  weeklyHours: formatHours(weeklyMinutesOf(schedule)),
  workdays: workdaysOf(schedule),
  custom: !isEvenSchedule(schedule),
  dayHours: {
    mon: formatHours(schedule.monMinutes),
    tue: formatHours(schedule.tueMinutes),
    wed: formatHours(schedule.wedMinutes),
    thu: formatHours(schedule.thuMinutes),
    fri: formatHours(schedule.friMinutes),
    sat: formatHours(schedule.satMinutes),
    sun: formatHours(schedule.sunMinutes),
  },
  breakText: schedule.breakMinutes === 0 ? "" : formatHours(schedule.breakMinutes),
  startText: schedule.startMinutes === null ? "" : formatTimeOfDay(schedule.startMinutes),
  breakStartText: schedule.breakStartMinutes === null ? "" : formatTimeOfDay(schedule.breakStartMinutes),
  percentText:
    schedule.fullTimeMinutes === null ? "" : formatPercent(weeklyMinutesOf(schedule), schedule.fullTimeMinutes),
  fullTimeText: schedule.fullTimeMinutes === null ? "" : formatHours(schedule.fullTimeMinutes),
});

/** The full-time week of a draft in minutes, or null when it is not typed as hours a week can be. */
const fullTimeOf = (draft: ScheduleDraft): number | null => {
  const minutes = parseHours(draft.fullTimeText);
  return minutes === null || minutes === 0 || minutes > WEEK_MINUTES ? null : minutes;
};

/** The hours a week a draft's share stands for, or null while the share or the full-time week does not read. */
const shareMinutesOf = (draft: ScheduleDraft): number | null => {
  const percent = parsePercent(draft.percentText);
  const fullTime = fullTimeOf(draft);
  return percent === null || fullTime === null ? null : Math.round((fullTime * percent) / 100);
};

/** The draft with its hours a week following its share, once that reads. */
const withShare = (draft: ScheduleDraft): ScheduleDraft => {
  const minutes = shareMinutesOf(draft);
  return minutes === null ? draft : { ...draft, weeklyHours: formatHours(minutes) };
};

/**
 * The draft with the share typed. The first share is taken of the hours typed
 * so far, which become the full-time week: "80" on a 42 hour week gives 33h 36m.
 */
export const withPercent = (draft: ScheduleDraft, percentText: string): ScheduleDraft =>
  withShare({
    ...draft,
    percentText,
    fullTimeText: draft.fullTimeText.trim() === "" ? draft.weeklyHours : draft.fullTimeText,
  });

/** The draft with the full-time week typed; the hours follow the share. */
export const withFullTime = (draft: ScheduleDraft, fullTimeText: string): ScheduleDraft =>
  withShare({ ...draft, fullTimeText });

/** The draft with the hours a week typed by hand, which ends them being a share. */
export const withWeeklyHours = (draft: ScheduleDraft, weeklyHours: string): ScheduleDraft => ({
  ...draft,
  weeklyHours,
  percentText: "",
});

export type ScheduleResult =
  | { readonly _tag: "Valid"; readonly schedule: WorkSchedule }
  | { readonly _tag: "Invalid"; readonly message: string };

const invalid = (message: string): ScheduleResult => ({ _tag: "Invalid", message });

const isDay = Schema.is(Day);

/** The schedule a draft stands for, or what is wrong with it. */
export const scheduleOf = (draft: ScheduleDraft): ScheduleResult => {
  const result = hoursOf(draft);
  if (result._tag === "Invalid") return result;
  const startMinutes = draft.startText.trim() === "" ? null : parseTimeOfDay(draft.startText);
  if (draft.startText.trim() !== "" && startMinutes === null) return invalid("Type the start as a time, e.g. 08:00.");
  const breakStartMinutes = draft.breakStartText.trim() === "" ? null : parseTimeOfDay(draft.breakStartText);
  if (draft.breakStartText.trim() !== "" && breakStartMinutes === null) {
    return invalid("Type when the break starts as a time, e.g. 12:00.");
  }
  const schedule = { ...result.schedule, startMinutes, breakStartMinutes };
  const problem = scheduleProblem(schedule);
  return problem === null ? { _tag: "Valid", schedule } : invalid(problem);
};

/** The hours and the break of a draft, without its times of day. */
const hoursOf = (draft: ScheduleDraft): ScheduleResult => {
  if (!isDay(draft.effectiveFrom)) return invalid("Pick the day the schedule starts on.");
  const breakMinutes = draft.breakText.trim() === "" ? 0 : parseDuration(draft.breakText, DAY_MINUTES);
  if (breakMinutes === null || breakMinutes > DAY_MINUTES) return invalid("Type the break as a duration, e.g. 45m.");
  const asShare = draft.percentText.trim() !== "";
  // With hours typed per day the share is not shown, so it cannot be wrong; the full-time week is kept if it reads.
  const fullTimeMinutes = asShare ? fullTimeOf(draft) : null;

  if (draft.custom) {
    const minutes = { mon: 0, tue: 0, wed: 0, thu: 0, fri: 0, sat: 0, sun: 0 };
    for (const weekday of draft.workdays) {
      const typed = parseHours(draft.dayHours[weekday]);
      if (typed === null) return invalid(`Type the hours for ${WEEKDAY_LABELS[weekday]}, e.g. 8 or 8:24.`);
      if (typed > DAY_MINUTES) return invalid(`${WEEKDAY_LABELS[weekday]} has more than 24 hours.`);
      minutes[weekday] = typed;
    }
    return {
      _tag: "Valid",
      schedule: {
        effectiveFrom: draft.effectiveFrom,
        monMinutes: minutes.mon,
        tueMinutes: minutes.tue,
        wedMinutes: minutes.wed,
        thuMinutes: minutes.thu,
        friMinutes: minutes.fri,
        satMinutes: minutes.sat,
        sunMinutes: minutes.sun,
        breakMinutes,
        startMinutes: null,
        breakStartMinutes: null,
        fullTimeMinutes,
      },
    };
  }

  if (asShare && fullTimeMinutes === null) return invalid("Type the full-time week in hours, e.g. 42.");
  if (asShare && parsePercent(draft.percentText) === null)
    return invalid("Type the workload as a percentage, e.g. 80.");
  const weeklyMinutes = asShare ? shareMinutesOf(draft) : parseHours(draft.weeklyHours);
  if (weeklyMinutes === null) return invalid("Type the hours a week, e.g. 42 or 42:30.");
  if (weeklyMinutes > 0 && draft.workdays.length === 0) return invalid("Pick at least one working day.");
  if (weeklyMinutes > draft.workdays.length * DAY_MINUTES) return invalid("That is more than 24 hours a day.");
  return {
    _tag: "Valid",
    schedule: evenSchedule({
      effectiveFrom: draft.effectiveFrom,
      weeklyMinutes,
      workdays: draft.workdays,
      breakMinutes,
      fullTimeMinutes,
    }),
  };
};

/* What saving or deleting a version does to days that are over. */

/** The days before today a version is in force on; `from` is null for the earliest version, which has no first day. */
export interface PastDays {
  readonly from: string | null;
  readonly until: string;
}

/** The days before `today` that `version` is in force on, or null when it has none. */
const pastDaysOf = (
  versions: ReadonlyArray<WorkSchedule>,
  version: WorkSchedule,
  today: string,
): PastDays | null => {
  const yesterday = addDays(today, -1);
  const isEarliest = versions.every((other) => other.effectiveFrom >= version.effectiveFrom);
  if (!isEarliest && version.effectiveFrom > yesterday) return null;
  const next = versions
    .filter((other) => other.effectiveFrom > version.effectiveFrom)
    .reduce<string | null>(
      (first, other) => (first === null || other.effectiveFrom < first ? other.effectiveFrom : first),
      null,
    );
  const lastDay = next === null ? yesterday : addDays(next, -1);
  return {
    from: isEarliest ? null : version.effectiveFrom,
    until: lastDay < yesterday ? lastDay : yesterday,
  };
};

/** "Mon, Nov 2, 2026 to Mon, Nov 23, 2026", or "every day up to ..." for the earliest version. */
export const describePastDays = (past: PastDays): string => {
  if (past.from === null) return `every day up to ${formatDate(past.until)}`;
  return past.from === past.until ? formatDate(past.from) : `${formatDate(past.from)} to ${formatDate(past.until)}`;
};

/** How saving a changed version treats the days it has been in force on. */
export type EditMode =
  /** No day of it is over, or nothing is saved yet: it is saved as typed. */
  | { readonly _tag: "Plain" }
  /** In force today, with days that are over: the change starts today unless the past is corrected too. */
  | { readonly _tag: "FromToday"; readonly past: PastDays }
  /** Replaced by a later version already: saving it changes only days that are over. */
  | { readonly _tag: "PastOnly"; readonly past: PastDays };

export const editModeOf = (saved: ReadonlyArray<WorkSchedule>, original: WorkSchedule, today: string): EditMode => {
  const past = saved.length === 0 ? null : pastDaysOf(saved, original, today);
  if (past === null) return { _tag: "Plain" };
  return scheduleOn(saved, today).effectiveFrom === original.effectiveFrom
    ? { _tag: "FromToday", past }
    : { _tag: "PastOnly", past };
};

export type SaveResult =
  | { readonly _tag: "Save"; readonly commands: ReadonlyArray<Command> }
  | { readonly _tag: "Invalid"; readonly message: string };

/**
 * The commands that save the form. Changing the version in force keeps the
 * days that are over as they were: the change is a new version from today,
 * unless `correctPast` says the old hours were wrong all along.
 */
export const saveCommands = (input: {
  /** The saved versions; empty while the default applies. */
  readonly saved: ReadonlyArray<WorkSchedule>;
  /** The version opened in the form, or null for a new one. */
  readonly original: WorkSchedule | null;
  readonly schedule: WorkSchedule;
  readonly today: string;
  readonly correctPast: boolean;
}): SaveResult => {
  const { saved, original, schedule, today } = input;
  const set = (version: WorkSchedule): Command => ({
    _tag: "SetWorkSchedule",
    schedule: version,
  });

  if (original !== null && !input.correctPast && editModeOf(saved, original, today)._tag === "FromToday") {
    if (sameSchedule({ ...schedule, effectiveFrom: original.effectiveFrom }, original))
      return { _tag: "Save", commands: [] };
    const fromToday = set({ ...schedule, effectiveFrom: today });
    if (original.effectiveFrom < today) return { _tag: "Save", commands: [fromToday] };
    // The earliest version, starting today or later, covers the past only by being the earliest:
    // it moves to the start to keep those days, and makes room for the change.
    return {
      _tag: "Save",
      commands: [
        set({
          ...original,
          effectiveFrom: DEFAULT_WORK_SCHEDULE.effectiveFrom,
        }),
        { _tag: "DeleteWorkSchedule", effectiveFrom: original.effectiveFrom },
        fromToday,
      ],
    };
  }

  const taken = saved.some(
    (version) => version.effectiveFrom === schedule.effectiveFrom && version.effectiveFrom !== original?.effectiveFrom,
  );
  if (taken)
    return {
      _tag: "Invalid",
      message: "Another version already starts on that day. Change that one instead.",
    };
  const moved = original !== null && original.effectiveFrom !== schedule.effectiveFrom;
  return {
    _tag: "Save",
    commands: [
      ...(moved
        ? [
            {
              _tag: "DeleteWorkSchedule" as const,
              effectiveFrom: original.effectiveFrom,
            },
          ]
        : []),
      set(schedule),
    ],
  };
};

/**
 * What deleting `version` does: the version that takes over its days, and the
 * days that are over among them, if any.
 */
export const deleteEffect = (
  saved: ReadonlyArray<WorkSchedule>,
  version: WorkSchedule,
  today: string,
): { readonly replacement: WorkSchedule; readonly past: PastDays | null } => ({
  replacement: scheduleOn(
    saved.filter((other) => other.effectiveFrom !== version.effectiveFrom),
    version.effectiveFrom,
  ),
  past: pastDaysOf(saved, version, today),
});
