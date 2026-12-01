import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A local calendar date, `YYYY-MM-DD`, that exists (no 30 February). */
export const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((day: string) =>
    Option.match(DateTime.make(`${day}T00:00:00Z`), {
      onNone: () => "not a calendar date",
      onSome: (parsed) => DateTime.formatIsoDate(parsed) === day || "not a calendar date",
    }),
  ),
);
export type Day = typeof Day.Type;

/** An instant in epoch milliseconds. */
export const Millis = Schema.Int;

/** A non-negative number of minutes. */
export const Minutes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Minutes that fit in one day. */
export const DayMinutes = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1440 }));

/** Text that is not empty once trimmed. */
export const Title = Schema.String.check(
  Schema.makeFilter((text: string) => text.trim().length > 0 || "must not be empty"),
);

/**
 * `ready`: never worked on. `started`: work has begun; the timer runs when
 * `runningSinceMs` is set, otherwise the task is paused. `done`: finished.
 */
export const TaskStatus = Schema.Literals(["ready", "started", "done"]);
export type TaskStatus = typeof TaskStatus.Type;

/**
 * Whether a task is in the user's list. `listed`: in the backlog until planned,
 * and carried over until done. `booked`: time an integration has on work the
 * user's list does not hold (a planning issue nobody is assigned to, an
 * internal task); it shows only on the days with time and is never carried
 * over. A row or backup without it is listed.
 */
export const TaskPresence = Schema.Literals(["listed", "booked"]);
export type TaskPresence = typeof TaskPresence.Type;

export const Task = Schema.Struct({
  id: Schema.String,
  title: Title,
  description: Schema.NullOr(Schema.String),
  estimateMinutes: Schema.NullOr(Minutes),
  position: Schema.Finite,
  status: TaskStatus,
  runningSinceMs: Schema.NullOr(Millis),
  doneAtMs: Schema.NullOr(Millis),
  doneDay: Schema.NullOr(Day),
  createdAtMs: Millis,
  updatedAtMs: Millis,
  presence: TaskPresence.pipe(Schema.withDecodingDefaultKey(Effect.succeed("listed" as const))),
});
export type Task = typeof Task.Type;

/**
 * Why a task is on a day's board: planned by the user, carried over from an
 * earlier day, only worked on, or removed by the user from a day that keeps the
 * row as a record. Ordered by rank (see `dayKindRank`).
 */
export const DayKind = Schema.Literals(["planned", "carried", "worked", "unplanned"]);
export type DayKind = typeof DayKind.Type;

const kindRanks: Record<DayKind, number> = { unplanned: 0, worked: 1, carried: 2, planned: 3 };

/** `planned > carried > worked > unplanned`. */
export const dayKindRank = (kind: DayKind): number => kindRanks[kind];

/** Kinds that can carry a planned budget; the others always have `plannedMinutes: null`. */
export const isPlanKind = (kind: DayKind): boolean => kind === "planned" || kind === "carried";

export const TaskDay = Schema.Struct({
  taskId: Schema.String,
  day: Day,
  kind: DayKind,
  position: Schema.Finite,
  plannedMinutes: Schema.NullOr(Minutes),
  createdAtMs: Millis,
});
export type TaskDay = typeof TaskDay.Type;

export const EntrySource = Schema.Literals(["timer", "manual", "integration"]);
export type EntrySource = typeof EntrySource.Type;

/**
 * A closed piece of tracked time. Either an interval (`startedAtMs <
 * endedAtMs`, within one local day) or, for integrations that keep only
 * durations per day, duration-only (both ends `null`, source `integration`).
 */
export const TimeEntry = Schema.Struct({
  id: Schema.String,
  taskId: Schema.String,
  day: Day,
  startedAtMs: Schema.NullOr(Millis),
  endedAtMs: Schema.NullOr(Millis),
  durationMs: Schema.Int.check(Schema.isGreaterThan(0)),
  source: EntrySource,
});
export type TimeEntry = typeof TimeEntry.Type;

/** An interval entry: both ends set. */
export interface IntervalEntry extends TimeEntry {
  readonly startedAtMs: number;
  readonly endedAtMs: number;
}

export const isInterval = (entry: TimeEntry): entry is IntervalEntry =>
  entry.startedAtMs !== null && entry.endedAtMs !== null;

/** One status change of a task, in order of `seq`. */
export const TaskTransition = Schema.Struct({
  seq: Schema.Int,
  taskId: Schema.String,
  fromStatus: TaskStatus,
  toStatus: TaskStatus,
  atMs: Millis,
  day: Day,
});
export type TaskTransition = typeof TaskTransition.Type;

export const Label = Schema.Struct({
  id: Schema.String,
  name: Title,
  /** `name` trimmed, NFC-normalized and lower-cased: unique among labels. */
  nameKey: Schema.String,
  color: Schema.String,
});
export type Label = typeof Label.Type;

/** The key that makes two label names the same label. */
export const labelNameKey = (name: string): string => name.trim().normalize("NFC").toLowerCase();

/** The days of a week, Monday first. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** A time of day in minutes after midnight, or `null` when none is set; a row or backup without it has none. */
const TimeOfDay = Schema.NullOr(DayMinutes).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

/** The minutes of a full-time week, or `null` when the hours are not a share of one; a row or backup without it has none. */
const FullTimeMinutes = Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10080 }))).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);

/**
 * The hours to work on each weekday, from `effectiveFrom` until the next
 * version starts. A day with 0 minutes is not a working day. `breakMinutes` is
 * the usual break on a working day. `startMinutes` is when a working day
 * usually starts and `breakStartMinutes` when its break does; they place the
 * day on the clock for the forecast and the review chart, and never change
 * what is tracked. `fullTimeMinutes` is the full-time week the hours are a
 * share of ("80% of 42h"); it only says how the hours were entered.
 */
export const WorkSchedule = Schema.Struct({
  effectiveFrom: Day,
  monMinutes: DayMinutes,
  tueMinutes: DayMinutes,
  wedMinutes: DayMinutes,
  thuMinutes: DayMinutes,
  friMinutes: DayMinutes,
  satMinutes: DayMinutes,
  sunMinutes: DayMinutes,
  breakMinutes: DayMinutes,
  startMinutes: TimeOfDay,
  breakStartMinutes: TimeOfDay,
  fullTimeMinutes: FullTimeMinutes,
});
export type WorkSchedule = typeof WorkSchedule.Type;

/** How much of a day is off: all of it, half of its hours, or a number of minutes. */
export const TimeOffPortion = Schema.Literals(["full", "half", "hours"]);
export type TimeOffPortion = typeof TimeOffPortion.Type;

/**
 * Time off as its source describes it, without the source: every day from
 * `startDay` to `endDay`, each by `portion`. `minutes` is set for `hours` only
 * and counts per day. `weekends: "skip"` leaves Saturdays and Sundays in the
 * range as they are. `kind` is the source's name for it ("Vacation"), `note`
 * what was written on it ("Ascension").
 */
export const TimeOffEntry = Schema.Struct({
  /** The source's id of the entry, which stays when the entry is edited there. */
  sourceId: Schema.String,
  startDay: Day,
  endDay: Day,
  portion: TimeOffPortion,
  minutes: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 }))),
  weekends: Schema.Literals(["skip", "include"]),
  kind: Schema.String,
  note: Schema.NullOr(Schema.String),
});
export type TimeOffEntry = typeof TimeOffEntry.Type;

/**
 * Time off: days, or part of them, without hours to work. It has no time of
 * day, so work tracked on such a day is never "during" it. A `source` keeps
 * its own entries, keyed by its id: an integration keeps them current, and
 * the user enters theirs under `OWN_TIME_OFF`.
 */
export const TimeOff = Schema.Struct({ source: Schema.String, ...TimeOffEntry.fields });
export type TimeOff = typeof TimeOff.Type;

/**
 * The source of time off the user enters in linday. Its entries include
 * weekends: a day without hours has nothing to take off, so the schedule
 * decides.
 */
export const OWN_TIME_OFF = "linday";

/** A balance or a change to it in minutes: over when positive, short when negative; at most 10,000 hours either way. */
export const BalanceMinutes = Schema.Int.check(Schema.isBetween({ minimum: -600_000, maximum: 600_000 }));

/**
 * Where the overtime balance starts. `firstDay` is the first day counted and
 * `openingMinutes` the balance before it: 0 on a first working day, or a
 * balance known from a statement at the end of the day before. `note` says
 * where that number came from. The balance is every counted day's worked time
 * less its target (the schedule's hours less time off), plus the corrections.
 */
export const BalanceStart = Schema.Struct({
  firstDay: Day,
  openingMinutes: BalanceMinutes,
  note: Schema.NullOr(Schema.String),
});
export type BalanceStart = typeof BalanceStart.Type;

/**
 * A change to the balance on `day` that is not tracked time: hours paid out,
 * dropped at a cap, or corrected by HR. `note` says why, so the balance never
 * moves without a reason on screen.
 */
export const BalanceCorrection = Schema.Struct({
  id: Schema.String,
  day: Day,
  minutes: BalanceMinutes,
  note: Title,
});
export type BalanceCorrection = typeof BalanceCorrection.Type;
