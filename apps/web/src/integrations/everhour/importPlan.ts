import { type Command, nextMidnight, startOfDay, type WorkdayPlan } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import { addDays } from "@/lib/time";
import { PULLED_PREFIX } from "./plan";

/*
 * The history import's rules without network or database: which days it may
 * fill, and how one day's Everhour totals become entries on the clock.
 * Everhour keeps only a total per task and day, so the import places them:
 * from the day's usual start, task after task, around the usual break, until
 * the total is used. The time between pieces is a gap, as every break is.
 */

/** The ids of an import's entries: `everhour:import:<import>:<Everhour task>:<day>:<n>`, owned by Everhour as every `everhour:` entry. */
export const IMPORT_PREFIX = `${PULLED_PREFIX}import:`;
export const importEntryPrefix = (importId: string) => `${IMPORT_PREFIX}${importId}:`;
const importEntryId = (importId: string, everhourTaskId: string, day: string, n: number) =>
  `${importEntryPrefix(importId)}${everhourTaskId}:${day}:${n}`;

/**
 * The last day an import may fill: the day before the earliest day linday has
 * any time on but an import's (from then on the pull writes Everhour's time,
 * and linday's own is there), and before the days the pull reads
 * (`pullFrom`). The user picks only the first day.
 */
export const lastImportDay = (pullFrom: string, earliestEntryDay: string | null): string => {
  const beforePull = addDays(pullFrom, -1);
  if (earliestEntryDay === null) return beforePull;
  const beforeEntries = addDays(earliestEntryDay, -1);
  return beforeEntries < beforePull ? beforeEntries : beforePull;
};

/** One Everhour task's total on a day, and the linday task it lands on. */
export interface DayTotal {
  readonly everhourTaskId: string;
  readonly taskId: string;
  readonly seconds: number;
}

/** The instant of a time of day (minutes after midnight) on `day`, 24:00 being the next midnight. */
const wallClock = (day: string, minutes: number, zone: DateTime.TimeZone): number => {
  if (minutes >= 1440) return nextMidnight(startOfDay(day, zone), zone);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return DateTime.toEpochMillis(DateTime.makeZonedUnsafe(`${day}T${hh}:${mm}:00`, { timeZone: zone, adjustForTimeZone: true }));
};

/**
 * The entries of one day's totals. Tasks go by total, most first (ties by
 * Everhour task id, so a second run lays out the same), back to back from the
 * plan's start, or `startMinutes` on a day without hours; a piece stops at the
 * usual break and goes on after it. A day longer than planned runs past its
 * usual end; what would cross midnight is one duration-only entry per task.
 * Lengths are real time in `zone`, so a daylight-saving day neither stretches
 * nor overlaps, and each task's entries add up to its total exactly.
 */
export const layoutDay = (input: {
  readonly importId: string;
  readonly day: string;
  readonly totals: ReadonlyArray<DayTotal>;
  readonly plan: WorkdayPlan | null;
  readonly startMinutes: number;
  readonly zone: DateTime.TimeZone;
}): Array<Extract<Command, { _tag: "AddTimeEntry" }>> => {
  const { importId, day, plan, zone } = input;
  const dayEnd = nextMidnight(startOfDay(day, zone), zone);
  const pause =
    plan?.pause == null
      ? null
      : { from: wallClock(day, plan.pause.startMinutes, zone), to: wallClock(day, plan.pause.endMinutes, zone) };
  let cursor = wallClock(day, plan?.startMinutes ?? input.startMinutes, zone);
  const ordered = input.totals
    .filter((total) => total.seconds > 0)
    .toSorted((a, b) => b.seconds - a.seconds || (a.everhourTaskId < b.everhourTaskId ? -1 : 1));
  const entries: Array<Extract<Command, { _tag: "AddTimeEntry" }>> = [];
  const rest: Array<{ readonly total: DayTotal; readonly ms: number; readonly n: number }> = [];
  for (const total of ordered) {
    let left = total.seconds * 1000;
    let n = 0;
    while (left > 0) {
      if (pause !== null && cursor >= pause.from && cursor < pause.to) cursor = pause.to;
      const until = pause !== null && cursor < pause.from ? pause.from : dayEnd;
      if (cursor >= until) break;
      const piece = Math.min(left, until - cursor);
      entries.push({
        _tag: "AddTimeEntry",
        id: importEntryId(importId, total.everhourTaskId, day, n++),
        taskId: total.taskId,
        time: { _tag: "Interval", startedAtMs: cursor, endedAtMs: cursor + piece },
      });
      cursor += piece;
      left -= piece;
    }
    if (left > 0) rest.push({ total, ms: left, n });
  }
  for (const { total, ms, n } of rest) {
    entries.push({
      _tag: "AddTimeEntry",
      id: importEntryId(importId, total.everhourTaskId, day, n),
      taskId: total.taskId,
      time: { _tag: "Duration", day, durationMs: ms },
    });
  }
  return entries;
};
