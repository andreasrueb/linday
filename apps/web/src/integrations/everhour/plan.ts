import type { DomainEvent } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/*
 * The Everhour rules that need no network or database: which Everhour task a
 * Linear key means, how much to correct, and what a record's history says
 * linday booked. Checked against Everhour on 2026-11-12: `POST /time` adds,
 * `PUT /time/{id}` sets, a timer run is booked to its start date in whole
 * minutes, and every record keeps a history of its changes with UTC times.
 */

export const EVERHOUR = "everhour";

/**
 * The Linear key at the end of an Everhour task name: `Title [WEB-241]`, or a
 * sub-issue `Title [WEB-24 > WEB-21]` (its own key first). The custom field
 * with the key is not used: it is wrong at least once (WEB-205 carries WEB-87).
 */
export const keyOfTaskName = (name: string): string | null => {
  const match = /\[([A-Z][A-Z0-9]*-\d+)(?:\s*>\s*[A-Z][A-Z0-9]*-\d+)*\]\s*$/.exec(name);
  return match?.[1] ?? null;
};

export const EverhourTaskRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Not completed or closed; time on a completed task is locked. */
  open: Schema.Boolean,
});
export type EverhourTaskRef = typeof EverhourTaskRef.Type;

export type KeyMatch =
  | { readonly _tag: "Found"; readonly task: EverhourTaskRef }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Ambiguous"; readonly tasks: ReadonlyArray<EverhourTaskRef> };

/**
 * The Everhour task for a Linear key among search results: the one whose name
 * ends with exactly that key, preferring open tasks. Search matches prefixes
 * too (WEB-24 finds WEB-241), so the name decides.
 */
export const matchByKey = (key: string, found: ReadonlyArray<EverhourTaskRef>): KeyMatch => {
  const exact = found.filter((task) => keyOfTaskName(task.name) === key);
  const open = exact.filter((task) => task.open);
  const candidates = open.length > 0 ? open : exact;
  const [only, ...rest] = candidates;
  if (only === undefined) return { _tag: "Missing" };
  return rest.length === 0 ? { _tag: "Found", task: only } : { _tag: "Ambiguous", tasks: candidates };
};

/**
 * One entry's time as Everhour books a timer run: rounded up to whole
 * minutes, in seconds. A day's share is the sum over its entries, so a run
 * the Everhour timer booked needs no correction.
 */
export const localSeconds = (ms: number): number => Math.ceil(ms / 60_000) * 60;

/**
 * The part of a running linday timer before Everhour's timer started (its
 * start was moved earlier, or Everhour's timer started late), in seconds:
 * linday's to send, as Everhour's timer books only from its own start. Whole
 * minutes, rounded down: the timer's run is rounded up and covers the rest.
 */
export const earlySeconds = (lindayStartMs: number, everhourStartMs: number): number =>
  Math.floor(Math.max(0, everhourStartMs - lindayStartMs) / 60_000) * 60;

/**
 * The part of a running linday timer that Everhour's day total holds already,
 * in seconds: its early part (`earlySeconds`, a start moved earlier) once
 * linday booked it, which is what the run day's booking holds beyond linday's
 * closed entries there. Never more than the early part (the rest of the run is
 * in Everhour's timer, which books only when it stops), never less than 0 (the
 * early part not sent yet). `everhourStartedAt` in Everhour's UTC text.
 */
export const runBookedSeconds = (run: {
  readonly startedAtMs: number;
  readonly everhourStartedAt: string;
  readonly bookedS: number;
  readonly closedS: number;
}): number => {
  const everhourStartMs = parseEverhourStamp(run.everhourStartedAt);
  if (everhourStartMs === null) return 0;
  return Math.max(0, Math.min(run.bookedS - run.closedS, earlySeconds(run.startedAtMs, everhourStartMs)));
};

/**
 * What to add to (or, negative, take from) Everhour so that linday's share of
 * the record matches its own time; 0 within a minute, which Everhour cannot
 * hold anyway (a timer run is rounded up to whole minutes).
 */
export const correctionFor = (localS: number, bookedS: number): number => {
  const delta = localS - bookedS;
  return Math.abs(delta) < 60 ? 0 : delta;
};

/** One change in a time record's history, as Everhour reports it. */
export interface HistoryEntry {
  /** Grows with every change. */
  readonly id: number;
  /** `TIMER` (a stopped timer run), `ADD`, `EDIT` or `REMOVE`. */
  readonly action: string;
  /** The change in seconds. */
  readonly time: number;
  /** UTC, `YYYY-MM-DD HH:mm:ss`, comparable as text. */
  readonly createdAt: string;
  readonly createdBy: number;
}

/** The newest history entry of a record, or 0 for none: what a run's booking comes after. */
export const lastHistoryId = (history: ReadonlyArray<HistoryEntry>): number =>
  history.reduce((last, entry) => Math.max(last, entry.id), 0);

/**
 * The entries a timer run booked into its record: the user's `TIMER` entries
 * after `afterId`, the newest entry right after the run started (a run's entry
 * is written when it stops). Without that id (it could not be read), entries
 * after the run's start time, which misses a run shorter than a second.
 */
export const runEntries = (
  history: ReadonlyArray<HistoryEntry>,
  run: { readonly afterId: number | null; readonly startedAt: string },
  userId: number,
): ReadonlyArray<HistoryEntry> =>
  history.filter(
    (entry) =>
      entry.action === "TIMER" &&
      entry.createdBy === userId &&
      (run.afterId === null ? entry.createdAt > run.startedAt : entry.id > run.afterId),
  );

/**
 * Whether a correction whose answer was lost reached Everhour, from its
 * record's history. Nothing identifies the write itself, so it is told only
 * when the history leaves no doubt: of the user's `ADD` and `EDIT` entries
 * since the correction (after history entry `after`, the newest before it was
 * sent; for one sent before linday noted that, from the time `since`), none
 * means it did not arrive, and exactly one of exactly that change means it
 * did. Anything else (several, another amount, no history at all, `deltaS` 0
 * for a timer run whose booking could not be read) is `unknown`: sending it
 * again could book it twice, and taking it as sent could lose it.
 */
export const pendingOutcome = (
  history: ReadonlyArray<HistoryEntry> | null,
  pending: { readonly deltaS: number; readonly since: string; readonly after: number | null },
  userId: number,
): "arrived" | "missing" | "unknown" => {
  if (history === null || pending.deltaS === 0) return "unknown";
  const mine = history.filter(
    (entry) =>
      (entry.action === "ADD" || entry.action === "EDIT") &&
      entry.createdBy === userId &&
      (pending.after === null ? entry.createdAt >= pending.since : entry.id > pending.after),
  );
  if (mine.length === 0) return "missing";
  return mine.length === 1 && mine[0]!.time === pending.deltaS ? "arrived" : "unknown";
};

/** A UTC instant as Everhour writes it (`2026-11-12 16:16:19`). */
export const everhourStamp = (ms: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(ms)).slice(0, 19).replace("T", " ");

/** Everhour's UTC text (`2026-11-12 16:16:19`) as epoch milliseconds, or `null` if it is not one. */
export const parseEverhourStamp = (stamp: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp)) return null;
  return Option.getOrNull(Option.map(DateTime.make(`${stamp.replace(" ", "T")}Z`), DateTime.toEpochMillis));
};

/** The task days whose tracked time the events changed. */
export const changedDays = (events: ReadonlyArray<DomainEvent>): ReadonlyArray<{ taskId: string; day: string }> => {
  const days = new Map<string, { taskId: string; day: string }>();
  const add = (taskId: string, day: string) => days.set(`${taskId}\u0000${day}`, { taskId, day });
  for (const event of events) {
    switch (event._tag) {
      case "TimeEntryAdded":
      case "TimeEntryDeleted":
        add(event.taskId, event.time.day);
        break;
      case "TimeEntryChanged":
        add(event.taskId, event.before.day);
        add(event.taskId, event.after.day);
        break;
      case "TaskDeleted":
        for (const day of Object.keys(event.removedTimeByDay)) add(event.taskId, day);
        break;
      default:
        break;
    }
  }
  return [...days.values()];
};
