import { type Command, nextDay, type TaskPresence } from "@linday/shared";
import { pulledEntryId } from "./plan";

/*
 * What a pull writes, without network or database: Everhour's day totals,
 * the time on work outside the list, and the entries that show what a record
 * holds beyond linday's share.
 */

/**
 * Everhour's time on work outside the list, per Everhour task and day
 * (`task|day`): on an Everhour task with no linday task or a booked one, the
 * part linday holds nowhere else that day. That is Everhour's time less what
 * linday booked to it and the time beyond that on listed tasks, so time a task
 * booked before it moved to another Everhour task, or was set not to be
 * booked, never shows twice. Shared out in Everhour's order; less than a
 * minute is rounding, not work.
 */
export const outsideShares = (
  records: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly seconds: number }>,
  tasksOf: ReadonlyMap<string, ReadonlyArray<{ readonly taskId: string; readonly presence: TaskPresence }>>,
  booked: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly bookedS: number }>,
): Map<string, number> => {
  const bookedOf = new Map(booked.map((row) => [`${row.taskId}|${row.day}`, row.bookedS]));
  const left = new Map<string, number>();
  const take = (day: string, seconds: number) => left.set(day, (left.get(day) ?? 0) - seconds);
  for (const record of records) take(record.day, -record.seconds);
  for (const row of booked) take(row.day, row.bookedS);
  const listed = (tasks: ReadonlyArray<{ readonly presence: TaskPresence }>) =>
    tasks.length > 1 || (tasks.length === 1 && tasks[0]!.presence === "listed");
  for (const record of records) {
    const tasks = tasksOf.get(record.taskId) ?? [];
    if (tasks.length === 1 && tasks[0]!.presence === "listed") {
      take(record.day, Math.max(0, record.seconds - (bookedOf.get(`${tasks[0]!.taskId}|${record.day}`) ?? 0)));
    }
  }
  const shares = new Map<string, number>();
  for (const record of records) {
    const tasks = tasksOf.get(record.taskId) ?? [];
    if (listed(tasks)) continue;
    const own = tasks.length === 1 ? (bookedOf.get(`${tasks[0]!.taskId}|${record.day}`) ?? 0) : 0;
    const share = Math.max(0, Math.min(record.seconds - own, left.get(record.day) ?? 0));
    if (share < 60) {
      shares.set(`${record.taskId}|${record.day}`, 0);
      continue;
    }
    take(record.day, share);
    shares.set(`${record.taskId}|${record.day}`, share);
  }
  return shares;
};

/** The days `from` to `to` cut at the end of each calendar month, earliest first. */
export const monthsOf = (from: string, to: string): Array<{ readonly from: string; readonly to: string }> => {
  const months: Array<{ from: string; to: string }> = [];
  let start = from;
  while (start <= to) {
    let end = start;
    while (end < to && nextDay(end).slice(0, 7) === start.slice(0, 7)) end = nextDay(end);
    months.push({ from: start, to: end });
    start = nextDay(end);
  }
  return months;
};

/** Everhour's total of every day in `range`, 0 for a day without records: the day was read. */
export const dayTotals = (
  range: { readonly from: string; readonly to: string },
  records: ReadonlyArray<{ readonly day: string; readonly seconds: number }>,
): Array<{ readonly day: string; readonly seconds: number }> => {
  const totals = new Map<string, number>();
  for (const record of records) totals.set(record.day, (totals.get(record.day) ?? 0) + record.seconds);
  const days: Array<{ day: string; seconds: number }> = [];
  for (let day = range.from; day <= range.to; day = nextDay(day)) days.push({ day, seconds: totals.get(day) ?? 0 });
  return days;
};

interface PulledEntry {
  readonly taskId: string;
  readonly day: string;
  readonly ms: number;
}

/**
 * The entries of Everhour's time, by id (`everhour:<task>:<day>`): on a task
 * day of a listed task what the record holds beyond what linday booked, on a
 * booked task its share of the time outside the list. Only an Everhour task
 * exactly one linday task books to has one.
 */
export const pulledEntries = (
  records: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly seconds: number }>,
  tasksOf: ReadonlyMap<string, ReadonlyArray<{ readonly taskId: string; readonly presence: TaskPresence }>>,
  booked: ReadonlyArray<{ readonly taskId: string; readonly day: string; readonly bookedS: number }>,
): Map<string, PulledEntry> => {
  const shares = outsideShares(records, tasksOf, booked);
  const bookedOf = new Map(booked.map((row) => [`${row.taskId}|${row.day}`, row.bookedS]));
  const wanted = new Map<string, PulledEntry>();
  for (const record of records) {
    const tasks = tasksOf.get(record.taskId) ?? [];
    if (tasks.length !== 1) continue;
    const { taskId, presence } = tasks[0]!;
    const seconds =
      presence === "listed"
        ? Math.max(0, record.seconds - (bookedOf.get(`${taskId}|${record.day}`) ?? 0))
        : (shares.get(`${record.taskId}|${record.day}`) ?? 0);
    wanted.set(pulledEntryId(taskId, record.day), { taskId, day: record.day, ms: seconds * 1000 });
  }
  return wanted;
};

/**
 * The commands that turn the pulled entries linday has into the `wanted`
 * ones: those no longer wanted (or empty) go, changed ones are edited, new
 * ones are added.
 */
export const pulledEntryCommands = (
  existing: ReadonlyArray<{ readonly id: string; readonly durationMs: number }>,
  wanted: ReadonlyMap<string, PulledEntry>,
): Array<Command> => {
  const left = new Map(wanted);
  const commands: Array<Command> = [];
  for (const entry of existing) {
    const want = left.get(entry.id);
    left.delete(entry.id);
    if (want === undefined || want.ms === 0) {
      commands.push({ _tag: "DeleteTimeEntry", entryId: entry.id });
    } else if (want.ms !== entry.durationMs) {
      commands.push({ _tag: "EditTimeEntry", entryId: entry.id, time: { _tag: "Duration", durationMs: want.ms } });
    }
  }
  for (const [id, want] of left) {
    if (want.ms > 0) {
      commands.push({
        _tag: "AddTimeEntry",
        id,
        taskId: want.taskId,
        time: { _tag: "Duration", day: want.day, durationMs: want.ms },
      });
    }
  }
  return commands;
};
