import {
  scheduledMinutesOn,
  type TimeOff,
  timeOffMinutesOn,
  timeOffOn,
  type WorkSchedule,
} from "@linday/shared";
import { formatHours } from "./schedule";

/** The time off of one day, as the screens say it. */
export interface DayOff {
  /** What it is called: the note written on it ("Ascension"), else its kind ("Vacation"). */
  readonly name: string;
  /** What follows the name: "half day", "2h", or the kind of a full day named by its note. */
  readonly detail: string | null;
  /** The amount in words: "Full day", "Half day (4h 12m)", "2h". */
  readonly amount: string;
  /** All of the day's hours are off. */
  readonly fullDay: boolean;
  readonly offMinutes: number;
  /** The day's hours by the work schedule, before the time off. */
  readonly scheduledMinutes: number;
  /** Where it comes from, e.g. `everhour`. */
  readonly sources: ReadonlyArray<string>;
}

const nameOf = (entry: TimeOff): string => entry.note ?? entry.kind;

const unique = (values: ReadonlyArray<string>): string[] => [...new Set(values)];

/**
 * The time off on `day`, or `null` when there is none or the day has no hours
 * to take off. Several entries on a day read as one: their names, and what
 * they take off together.
 */
export const dayOffOn = (
  versions: ReadonlyArray<WorkSchedule>,
  day: string,
  timeOff: ReadonlyArray<TimeOff>,
): DayOff | null => {
  const entries = timeOffOn(timeOff, day);
  const offMinutes = timeOffMinutesOn(versions, day, entries);
  if (offMinutes === 0) return null;
  const scheduledMinutes = scheduledMinutesOn(versions, day);
  const fullDay = offMinutes === scheduledMinutes;
  const only = entries.length === 1 ? entries[0]! : null;
  const halfDay = only !== null && only.portion === "half";
  return {
    name: unique(entries.map(nameOf)).join(", "),
    detail: fullDay
      ? only !== null && only.note !== null && only.note !== only.kind
        ? only.kind
        : null
      : halfDay
        ? "half day"
        : formatHours(offMinutes),
    amount: fullDay ? "Full day" : halfDay ? `Half day (${formatHours(offMinutes)})` : formatHours(offMinutes),
    fullDay,
    offMinutes,
    scheduledMinutes,
    sources: unique(entries.map((entry) => entry.source)),
  };
};

/** The chip's text: "Vacation · half day", "Christmas · Holiday", "Vacation". */
export const dayOffLabel = (off: DayOff): string => (off.detail === null ? off.name : `${off.name} · ${off.detail}`);

const SOURCE_NAMES: Readonly<Record<string, string>> = { everhour: "Everhour" };

/** The sources by name, e.g. "Everhour". */
export const sourceNames = (off: DayOff): string => off.sources.map((source) => SOURCE_NAMES[source] ?? source).join(", ");
