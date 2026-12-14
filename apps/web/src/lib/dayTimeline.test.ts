import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import type { DayChart } from "@/data/Reads";
import {
  applySeamPreview,
  buildTimeline,
  commandForInsertBreakAtSeam,
  commandForRemoveBreak,
  commandForSeamMove,
  commandForSplitWork,
  commandsForStitchSmallBreaks,
  workItemsOf,
} from "./dayTimeline";

const zone = DateTime.zoneMakeNamedUnsafe("UTC");
const DAY = "2026-11-03";
const at = (hhmm: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${DAY}T${hhmm}:00Z`));

const entry = (id: string, taskId: string, title: string, start: string, end: string) => ({
  id,
  taskId,
  title,
  day: DAY,
  startedAtMs: at(start),
  endedAtMs: at(end),
  durationMs: at(end) - at(start),
  source: "timer" as const,
  createdAtMs: at(end),
  estimateMinutes: null,
  doneDay: null,
  trackedBeforeMs: 0,
});

describe("dayTimeline", () => {
  test("builds segments, seams, and totals for adjacent and separated entries", () => {
    const chart: DayChart = {
      entries: [
        entry("e1", "t1", "API schema", "09:00", "10:30"),
        entry("e2", "t2", "Token refresh", "10:30", "12:00"),
        entry("e3", "t2", "Token refresh", "12:15", "13:00"),
      ],
      running: null,
    };
    const items = workItemsOf(chart, DAY, false, at("14:00"), zone);
    const view = buildTimeline(items, DAY, false, at("14:00"), zone);

    expect(view.segments.map((s) => s.kind)).toEqual(["entry", "entry", "break", "entry"]);
    expect(view.seams.map((s) => s.kind)).toEqual(["firstStart", "shared", "breakStart", "breakEnd", "lastEnd"]);
    expect(view.trackedMs).toBe(225 * 60_000);
    expect(view.breakMs).toBe(15 * 60_000);
  });

  test("closing a break seam emits ShiftBoundary so same-task entries auto-stitch", () => {
    const chart: DayChart = {
      entries: [entry("e1", "t1", "Token refresh", "10:30", "12:00"), entry("e2", "t1", "Token refresh", "12:15", "13:00")],
      running: null,
    };
    const view = buildTimeline(workItemsOf(chart, DAY, false, at("14:00"), zone), DAY, false, at("14:00"), zone);
    const breakStart = view.seams.find((s) => s.kind === "breakStart")!;
    const breakEnd = view.seams.find((s) => s.kind === "breakEnd")!;

    expect(commandForSeamMove(breakStart, at("12:15"))).toEqual({
      _tag: "ShiftBoundary",
      previousEntryId: "e1",
      next: { _tag: "Entry", entryId: "e2" },
      atMs: at("12:15"),
    });
    expect(commandForSeamMove(breakEnd, at("12:00"))).toEqual({
      _tag: "ShiftBoundary",
      previousEntryId: "e1",
      next: { _tag: "Entry", entryId: "e2" },
      atMs: at("12:00"),
    });
    // Partial move edits only that side
    expect(commandForSeamMove(breakStart, at("12:05"))).toEqual({
      _tag: "EditTimeEntry",
      entryId: "e1",
      time: { _tag: "Interval", startedAtMs: at("10:30"), endedAtMs: at("12:05") },
    });
  });

  test("inserts a 15m break at a continuous seam and splits a single block with a break", () => {
    const chart: DayChart = {
      entries: [entry("e1", "t1", "API schema", "09:00", "10:30"), entry("e2", "t2", "Token refresh", "10:30", "12:00")],
      running: null,
    };
    const items = workItemsOf(chart, DAY, false, at("14:00"), zone);
    const view = buildTimeline(items, DAY, false, at("14:00"), zone);
    const shared = view.seams.find((s) => s.kind === "shared")!;

    expect(commandForInsertBreakAtSeam(shared)).toEqual({
      _tag: "InsertBreak",
      previousEntryId: "e1",
      next: { _tag: "Entry", entryId: "e2" },
      startMs: at("10:23"),
      endMs: at("10:38"),
    });

    expect(commandForSplitWork(items[0]!, at("09:45"))).toEqual({
      _tag: "SplitEntryWithBreak",
      target: { _tag: "Entry", entryId: "e1" },
      startMs: at("09:38"),
      endMs: at("09:53"),
    });
  });

  test("remove break supports prev, next, and middle modes and live preview updates items", () => {
    const chart: DayChart = {
      entries: [entry("e1", "t1", "API schema", "09:00", "10:00"), entry("e2", "t2", "Token refresh", "10:30", "11:30")],
      running: null,
    };
    const items = workItemsOf(chart, DAY, false, at("14:00"), zone);
    const view = buildTimeline(items, DAY, false, at("14:00"), zone);
    const brk = view.segments.find((s) => s.kind === "break")!;

    expect(commandForRemoveBreak(brk, "next")).toEqual({
      _tag: "ShiftBoundary",
      previousEntryId: "e1",
      next: { _tag: "Entry", entryId: "e2" },
      atMs: at("10:00"),
    });
    expect(commandForRemoveBreak(brk, "middle")).toEqual({
      _tag: "ShiftBoundary",
      previousEntryId: "e1",
      next: { _tag: "Entry", entryId: "e2" },
      atMs: at("10:15"),
    });

    const breakStart = view.seams.find((s) => s.kind === "breakStart")!;
    const preview = applySeamPreview(items, breakStart, at("10:20"));
    expect(preview[0]!.endMs).toBe(at("10:20"));
    expect(preview[1]!.startMs).toBe(at("10:30"));
  });

  test("commandsForStitchSmallBreaks chains surviving ids across same-task auto-stitches", () => {
    const chart: DayChart = {
      entries: [
        entry("e1", "t1", "Quick links", "10:19", "11:33"),
        entry("e2", "t1", "Quick links", "11:34", "12:14"), // 1m gap, same task -> e1 survives
        entry("e3", "t2", "Sentry", "12:15", "12:49"), // 1m gap -> references surviving e1!
        entry("e4", "t2", "Sentry", "13:50", "15:45"), // 61m real break -> untouched
      ],
      running: null,
    };
    const view = buildTimeline(workItemsOf(chart, DAY, false, at("16:00"), zone), DAY, false, at("16:00"), zone);
    expect(commandsForStitchSmallBreaks(view.segments, 2 * 60_000)).toEqual([
      { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Entry", entryId: "e2" }, atMs: at("11:33") },
      { _tag: "ShiftBoundary", previousEntryId: "e1", next: { _tag: "Entry", entryId: "e3" }, atMs: at("12:14") },
    ]);
  });
});
