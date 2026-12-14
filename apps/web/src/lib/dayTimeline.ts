import { type BoundaryNext, type Command as LindayCommand, dayOf, nextMidnight, startOfDay } from "@linday/shared";
import type * as DateTime from "effect/DateTime";
import type { DayChart } from "@/data/Reads";
import { pulledBy } from "./integrationNames";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** Minimum duration kept on a segment when dragging or inserting a break. */
export const MIN_SEGMENT_MS = 5 * MINUTE_MS;
/** Default break length inserted by the quick ☕ button or block split. */
export const DEFAULT_BREAK_MS = 15 * MINUTE_MS;

export interface TimelineWork {
  readonly id: string;
  readonly kind: "entry" | "running";
  readonly entryId: string | null;
  readonly taskId: string;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly editable: boolean;
}

export interface TimelineBreak {
  readonly id: string;
  readonly kind: "break";
  readonly startMs: number;
  readonly endMs: number;
  readonly prev: TimelineWork;
  readonly next: TimelineWork;
}

export type TimelineSegment = TimelineWork | TimelineBreak;

export type TimelineSeam =
  | {
      readonly key: string;
      readonly kind: "firstStart";
      readonly atMs: number;
      readonly minMs: number;
      readonly maxMs: number;
      readonly work: TimelineWork;
    }
  | {
      readonly key: string;
      readonly kind: "lastEnd";
      readonly atMs: number;
      readonly minMs: number;
      readonly maxMs: number;
      readonly work: TimelineWork;
    }
  | {
      readonly key: string;
      readonly kind: "shared";
      readonly atMs: number;
      readonly minMs: number;
      readonly maxMs: number;
      readonly prev: TimelineWork;
      readonly next: TimelineWork;
    }
  | {
      readonly key: string;
      readonly kind: "breakStart";
      readonly atMs: number;
      readonly minMs: number;
      readonly maxMs: number;
      readonly prev: TimelineWork;
      readonly next: TimelineWork;
    }
  | {
      readonly key: string;
      readonly kind: "breakEnd";
      readonly atMs: number;
      readonly minMs: number;
      readonly maxMs: number;
      readonly prev: TimelineWork;
      readonly next: TimelineWork;
    };

export interface TimelineView {
  readonly items: ReadonlyArray<TimelineWork>;
  readonly segments: ReadonlyArray<TimelineSegment>;
  readonly seams: ReadonlyArray<TimelineSeam>;
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly trackedMs: number;
  readonly breakMs: number;
}

const nextTargetOf = (work: TimelineWork): BoundaryNext =>
  work.kind === "running" ? { _tag: "Running", taskId: work.taskId } : { _tag: "Entry", entryId: work.entryId! };

/** Extracts sorted interval work items for `day` (including today's running segment). */
export const workItemsOf = (
  chart: DayChart,
  day: string,
  isToday: boolean,
  nowMs: number,
  zone: DateTime.TimeZone,
): ReadonlyArray<TimelineWork> => {
  const items: TimelineWork[] = [];
  for (const entry of chart.entries) {
    if (entry.startedAtMs === null || entry.endedAtMs === null) continue;
    if (entry.day !== day) continue;
    items.push({
      id: entry.id,
      kind: "entry",
      entryId: entry.id,
      taskId: entry.taskId,
      title: entry.title,
      startMs: entry.startedAtMs,
      endMs: entry.endedAtMs,
      editable: pulledBy(entry.id) === null,
    });
  }
  items.sort((a, b) => a.startMs - b.startMs);
  const running = chart.running;
  if (isToday && running !== null && dayOf(running.runningSinceMs, zone) === day && nowMs > running.runningSinceMs) {
    items.push({
      id: `running:${running.taskId}`,
      kind: "running",
      entryId: null,
      taskId: running.taskId,
      title: running.title,
      startMs: running.runningSinceMs,
      endMs: nowMs,
      editable: true,
    });
  }
  return items;
};

/** Projects a live seam drag onto `items` without mutating the source data. */
export const applySeamPreview = (
  items: ReadonlyArray<TimelineWork>,
  seam: TimelineSeam,
  targetMs: number,
): ReadonlyArray<TimelineWork> => {
  const clamped = Math.max(seam.minMs, Math.min(seam.maxMs, targetMs));
  return items.map((item) => {
    switch (seam.kind) {
      case "firstStart":
        return item.id === seam.work.id ? { ...item, startMs: clamped } : item;
      case "lastEnd":
        return item.id === seam.work.id ? { ...item, endMs: clamped } : item;
      case "shared":
        if (item.id === seam.prev.id) return { ...item, endMs: clamped };
        if (item.id === seam.next.id) return { ...item, startMs: clamped };
        return item;
      case "breakStart":
        return item.id === seam.prev.id ? { ...item, endMs: clamped } : item;
      case "breakEnd":
        return item.id === seam.next.id ? { ...item, startMs: clamped } : item;
    }
  });
};

/** Builds segments, draggable seams, axis window, and totals for a day's work items. */
export const buildTimeline = (
  items: ReadonlyArray<TimelineWork>,
  day: string,
  isToday: boolean,
  nowMs: number,
  zone: DateTime.TimeZone,
): TimelineView => {
  const dayStartMs = startOfDay(day, zone);
  const dayEndMs = nextMidnight(dayStartMs, zone);
  const maxEndMs = isToday ? Math.min(nowMs, dayEndMs) : dayEndMs;

  const segments: TimelineSegment[] = [];
  let trackedMs = 0;
  let breakMs = 0;

  for (let i = 0; i < items.length; i++) {
    const cur = items[i]!;
    if (i > 0) {
      const prev = items[i - 1]!;
      if (cur.startMs > prev.endMs) {
        const gap = cur.startMs - prev.endMs;
        breakMs += gap;
        segments.push({
          id: `break:${prev.id}:${cur.id}`,
          kind: "break",
          startMs: prev.endMs,
          endMs: cur.startMs,
          prev,
          next: cur,
        });
      }
    }
    trackedMs += Math.max(0, cur.endMs - cur.startMs);
    segments.push(cur);
  }

  const seams: TimelineSeam[] = [];
  if (items.length > 0) {
    const first = items[0]!;
    if (first.editable) {
      const maxFirst = Math.max(first.startMs, first.endMs - MIN_SEGMENT_MS);
      seams.push({
        key: `first:${first.id}`,
        kind: "firstStart",
        atMs: first.startMs,
        minMs: dayStartMs,
        maxMs: maxFirst,
        work: first,
      });
    }

    for (let i = 0; i < items.length - 1; i++) {
      const prev = items[i]!;
      const next = items[i + 1]!;
      if (prev.endMs === next.startMs) {
        if (prev.editable && next.editable) {
          const minMs = Math.min(prev.endMs, prev.startMs + MIN_SEGMENT_MS);
          const maxMs = Math.max(next.startMs, next.endMs - MIN_SEGMENT_MS);
          seams.push({
            key: `shared:${prev.id}:${next.id}`,
            kind: "shared",
            atMs: prev.endMs,
            minMs,
            maxMs,
            prev,
            next,
          });
        }
      } else {
        if (prev.editable) {
          seams.push({
            key: `end:${prev.id}`,
            kind: "breakStart",
            atMs: prev.endMs,
            minMs: Math.min(prev.endMs, prev.startMs + MIN_SEGMENT_MS),
            maxMs: next.startMs,
            prev,
            next,
          });
        }
        if (next.editable) {
          seams.push({
            key: `start:${next.id}`,
            kind: "breakEnd",
            atMs: next.startMs,
            minMs: prev.endMs,
            maxMs: Math.max(next.startMs, next.endMs - MIN_SEGMENT_MS),
            prev,
            next,
          });
        }
      }
    }

    const last = items.at(-1)!;
    if (last.kind === "entry" && last.editable) {
      seams.push({
        key: `last:${last.id}`,
        kind: "lastEnd",
        atMs: last.endMs,
        minMs: Math.min(last.endMs, last.startMs + MIN_SEGMENT_MS),
        maxMs: Math.max(last.endMs, maxEndMs),
        work: last,
      });
    }
  }

  // Axis window: round to whole hours around the day's span, with at least a 2h window.
  let windowStartMs = dayStartMs + 9 * HOUR_MS;
  let windowEndMs = dayStartMs + 17 * HOUR_MS;
  if (items.length > 0) {
    const earliest = items[0]!.startMs;
    const latest = items.at(-1)!.endMs;
    const startOffsetH = Math.floor((earliest - dayStartMs) / HOUR_MS);
    const endOffsetH = Math.ceil((latest - dayStartMs) / HOUR_MS);
    windowStartMs = Math.max(dayStartMs, dayStartMs + startOffsetH * HOUR_MS);
    windowEndMs = Math.min(dayEndMs, Math.max(windowStartMs + 2 * HOUR_MS, dayStartMs + endOffsetH * HOUR_MS));
  }

  return { items, segments, seams, windowStartMs, windowEndMs, trackedMs, breakMs };
};

/** Snaps `rawMs` to `stepMs` (default 5m) and clamps within `[minMs, maxMs]`. */
export const snapMs = (rawMs: number, stepMs: number, minMs: number, maxMs: number): number => {
  const snapped = Math.round(rawMs / stepMs) * stepMs;
  return Math.max(minMs, Math.min(maxMs, snapped));
};

/** The command that moves `seam` to `targetMs`, or `null` when unchanged or invalid. */
export const commandForSeamMove = (seam: TimelineSeam, targetMs: number): LindayCommand | null => {
  const atMs = Math.max(seam.minMs, Math.min(seam.maxMs, targetMs));
  if (atMs === seam.atMs) return null;

  switch (seam.kind) {
    case "firstStart":
      return seam.work.kind === "running"
        ? { _tag: "CorrectRunningStart", taskId: seam.work.taskId, atMs }
        : {
            _tag: "EditTimeEntry",
            entryId: seam.work.entryId!,
            time: { _tag: "Interval", startedAtMs: atMs, endedAtMs: seam.work.endMs },
          };
    case "lastEnd":
      return seam.work.entryId === null
        ? null
        : {
            _tag: "EditTimeEntry",
            entryId: seam.work.entryId,
            time: { _tag: "Interval", startedAtMs: seam.work.startMs, endedAtMs: atMs },
          };
    case "shared":
      return seam.prev.entryId === null
        ? null
        : { _tag: "ShiftBoundary", previousEntryId: seam.prev.entryId, next: nextTargetOf(seam.next), atMs };
    case "breakStart":
      if (seam.prev.entryId === null) return null;
      // Closing the break completely uses ShiftBoundary so same-task entries auto-stitch.
      if (atMs >= seam.next.startMs && seam.next.editable) {
        return {
          _tag: "ShiftBoundary",
          previousEntryId: seam.prev.entryId,
          next: nextTargetOf(seam.next),
          atMs: seam.next.startMs,
        };
      }
      return {
        _tag: "EditTimeEntry",
        entryId: seam.prev.entryId,
        time: { _tag: "Interval", startedAtMs: seam.prev.startMs, endedAtMs: atMs },
      };
    case "breakEnd":
      if (atMs <= seam.prev.endMs && seam.prev.entryId !== null && seam.prev.editable) {
        return {
          _tag: "ShiftBoundary",
          previousEntryId: seam.prev.entryId,
          next: nextTargetOf(seam.next),
          atMs: seam.prev.endMs,
        };
      }
      return seam.next.kind === "running"
        ? { _tag: "CorrectRunningStart", taskId: seam.next.taskId, atMs }
        : {
            _tag: "EditTimeEntry",
            entryId: seam.next.entryId!,
            time: { _tag: "Interval", startedAtMs: atMs, endedAtMs: seam.next.endMs },
          };
  }
};

/** Computes a break `[startMs, endMs]` around `seam.atMs` that leaves at least `MIN_SEGMENT_MS` on both sides. */
export const breakWindowAtSeam = (
  seam: Extract<TimelineSeam, { readonly kind: "shared" }>,
  breakMs: number = DEFAULT_BREAK_MS,
): { readonly startMs: number; readonly endMs: number } | null => {
  const minStart = seam.prev.startMs + MIN_SEGMENT_MS;
  const maxEnd = seam.next.endMs - MIN_SEGMENT_MS;
  const available = maxEnd - minStart;
  if (available < MINUTE_MS) return null;
  const len = Math.min(breakMs, available);
  const half = Math.floor(len / 2 / MINUTE_MS) * MINUTE_MS;
  let startMs = seam.atMs - half;
  let endMs = startMs + len;
  if (startMs < minStart) {
    startMs = minStart;
    endMs = startMs + len;
  } else if (endMs > maxEnd) {
    endMs = maxEnd;
    startMs = endMs - len;
  }
  return startMs < endMs ? { startMs, endMs } : null;
};

/** Inserts a break at a continuous seam. */
export const commandForInsertBreakAtSeam = (
  seam: Extract<TimelineSeam, { readonly kind: "shared" }>,
  breakMs: number = DEFAULT_BREAK_MS,
): LindayCommand | null => {
  if (seam.prev.entryId === null) return null;
  const win = breakWindowAtSeam(seam, breakMs);
  if (win === null) return null;
  return {
    _tag: "InsertBreak",
    previousEntryId: seam.prev.entryId,
    next: nextTargetOf(seam.next),
    startMs: win.startMs,
    endMs: win.endMs,
  };
};

/** Removes a break by giving its time to `prev`, `next`, or splitting in the `middle` (auto-stitches same task). */
export const commandForRemoveBreak = (brk: TimelineBreak, mode: "prev" | "next" | "middle"): LindayCommand | null => {
  if (brk.prev.entryId === null || !brk.prev.editable || !brk.next.editable) return null;
  const atMs =
    mode === "prev"
      ? brk.endMs
      : mode === "next"
        ? brk.startMs
        : Math.round((brk.startMs + brk.endMs) / 2 / MINUTE_MS) * MINUTE_MS;
  return {
    _tag: "ShiftBoundary",
    previousEntryId: brk.prev.entryId,
    next: nextTargetOf(brk.next),
    atMs,
  };
};

/**
 * Builds an ordered `executeAll` batch of `ShiftBoundary` commands that closes
 * every editable break `<= maxGapMs` in one atomic transaction. Tracks which
 * entry id survives when consecutive same-task segments auto-stitch so later
 * commands in the batch never reference a deleted entry id.
 */
export const commandsForStitchSmallBreaks = (
  segments: ReadonlyArray<TimelineSegment>,
  maxGapMs: number,
): ReadonlyArray<LindayCommand> => {
  const commands: LindayCommand[] = [];
  let survivingId: string | null = null;
  let survivingTaskId: string | null = null;
  let survivingEditable = false;

  for (const seg of segments) {
    if (seg.kind !== "break") {
      if (survivingId === null) {
        survivingId = seg.entryId;
        survivingTaskId = seg.taskId;
        survivingEditable = seg.editable;
      }
      continue;
    }

    const gap = seg.endMs - seg.startMs;
    const prevId = survivingId ?? seg.prev.entryId;
    const prevTaskId = survivingTaskId ?? seg.prev.taskId;
    const prevEditable = survivingId !== null ? survivingEditable : seg.prev.editable;

    if (gap <= maxGapMs && prevId !== null && prevEditable && seg.next.editable) {
      commands.push({
        _tag: "ShiftBoundary",
        previousEntryId: prevId,
        next: nextTargetOf(seg.next),
        atMs: seg.startMs,
      });
      if (prevTaskId === seg.next.taskId && seg.next.kind === "entry") {
        // Same task stitched into `prevId`: keep `survivingId` pointing at `prevId`.
        survivingId = prevId;
        survivingTaskId = prevTaskId;
        survivingEditable = prevEditable;
      } else {
        survivingId = seg.next.entryId;
        survivingTaskId = seg.next.taskId;
        survivingEditable = seg.next.editable;
      }
    } else {
      survivingId = seg.next.entryId;
      survivingTaskId = seg.next.taskId;
      survivingEditable = seg.next.editable;
    }
  }

  return commands;
};

/** Computes a break `[startMs, endMs]` inside `work` near `atMs`, leaving `MIN_SEGMENT_MS` on both sides. */
export const splitWindowInWork = (
  work: TimelineWork,
  atMs: number,
  breakMs: number = DEFAULT_BREAK_MS,
): { readonly startMs: number; readonly endMs: number } | null => {
  if (!work.editable) return null;
  const minStart = work.startMs + MIN_SEGMENT_MS;
  const maxEnd = work.endMs - MIN_SEGMENT_MS;
  const available = maxEnd - minStart;
  if (available < MINUTE_MS) return null;
  const len = Math.min(breakMs, available);
  const half = Math.floor(len / 2 / MINUTE_MS) * MINUTE_MS;
  const snapped = Math.round(atMs / (5 * MINUTE_MS)) * (5 * MINUTE_MS);
  let startMs = snapped - half;
  let endMs = startMs + len;
  if (startMs < minStart) {
    startMs = minStart;
    endMs = startMs + len;
  } else if (endMs > maxEnd) {
    endMs = maxEnd;
    startMs = endMs - len;
  }
  return startMs < endMs ? { startMs, endMs } : null;
};

/** Splits a single completed entry or running segment around a break near `atMs`. */
export const commandForSplitWork = (
  work: TimelineWork,
  atMs: number,
  breakMs: number = DEFAULT_BREAK_MS,
): LindayCommand | null => {
  const win = splitWindowInWork(work, atMs, breakMs);
  if (win === null) return null;
  return {
    _tag: "SplitEntryWithBreak",
    target: nextTargetOf(work),
    startMs: win.startMs,
    endMs: win.endMs,
  };
};

/** Hour tick timestamps across `[windowStartMs, windowEndMs]`. */
export const axisHourTicks = (windowStartMs: number, windowEndMs: number): ReadonlyArray<number> => {
  const hours = Math.round((windowEndMs - windowStartMs) / HOUR_MS);
  const step = hours > 10 ? 2 : 1;
  const ticks: number[] = [];
  for (let h = 0; h <= hours; h += step) ticks.push(windowStartMs + h * HOUR_MS);
  return ticks;
};
