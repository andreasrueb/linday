import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import {
  type PlotEntry,
  computeAverageCurve,
  computeCumulativeCurve,
  computeEstimateSeries,
  gapBands,
  ribbonBlocks,
  normalizeOverlappingEntries,
  pauseSpans,
} from "./cycleChartMath";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");

/** A local time in Zurich, e.g. "2026-01-01T22:30". */
function local(time: string): DateTime.Zoned {
  return DateTime.makeZonedUnsafe(time, { timeZone: zone, adjustForTimeZone: true });
}

function makeEntry(taskId: string, start: string, end: string, done = false, estimateMinutes: number | null = null): PlotEntry {
  return {
    taskId,
    title: taskId,
    done,
    estimateMinutes,
    estimateUsedMinutes: 0,
    startedAtMs: DateTime.toEpochMillis(local(start)),
    endedAtMs: DateTime.toEpochMillis(local(end)),
  };
}

function expectNear(actual: number, expected: number, digits: number = 4): void {
  expect(actual).toBeCloseTo(expected, digits);
}

describe("cycle chart overlap normalization", () => {
  test("pushes overlapping entries forward sequentially", () => {
    const entries: PlotEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30"),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00"),
    ];

    const normalized = normalizeOverlappingEntries(entries, false, local("2026-01-01T23:00"));

    expect(normalized).toHaveLength(2);
    expectNear(normalized[0]!.startHour, 22);
    expectNear(normalized[0]!.endHour, 22.5);
    expectNear(normalized[1]!.startHour, 22.5);
    expectNear(normalized[1]!.endHour, 23 + 10 / 60);
  });

  test("keeps cumulative curve monotonic in x with overlaps", () => {
    const entries: PlotEntry[] = [
      makeEntry("task-1", "2026-01-01T22:00", "2026-01-01T22:30"),
      makeEntry("task-2", "2026-01-01T22:20", "2026-01-01T23:00"),
    ];

    const curve = computeCumulativeCurve(entries, false, local("2026-01-01T23:00"));

    expect(curve).toHaveLength(4);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.x).toBeGreaterThanOrEqual(curve[i - 1]!.x);
    }

    expectNear(curve.at(-1)!.y, 70);
  });
});

/** Work on 5 January in Zurich: a task's piece from `from` to `to` ("09:00"), `null` while running. */
const piece = (
  taskId: string,
  from: string,
  to: string | null,
  task: { readonly estimate?: number; readonly done?: boolean; readonly usedBefore?: number } = {},
): PlotEntry => ({
  taskId,
  title: `Task ${taskId}`,
  done: task.done ?? false,
  estimateMinutes: task.estimate ?? null,
  estimateUsedMinutes: task.usedBefore ?? 0,
  startedAtMs: DateTime.toEpochMillis(local(`2026-01-05T${from}`)),
  endedAtMs: to === null ? null : DateTime.toEpochMillis(local(`2026-01-05T${to}`)),
});
const evening = local("2026-01-05T20:00");
/** A time of the clock as the chart's hours: "13:30" is 13.5. */
const at = (hhmm: string) => {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours! + minutes! / 60;
};

describe("estimated progress", () => {
  test("a day without time has no lines", () => {
    expect(computeEstimateSeries([], true, evening)).toEqual({ tracked: [], estimated: [], overRuns: [], steps: [] });
  });

  test("a task finished under its estimate rises with its work, then steps up to all of it at its end", () => {
    // Bug caught: no step at the finish, or the step to the estimate plus the time (counting it twice).
    const series = computeEstimateSeries([piece("a", "09:00", "11:30", { estimate: 240, done: true })], false, evening);
    expect(series.estimated).toEqual([
      { x: 9, y: 0 },
      { x: 11.5, y: 150 },
      { x: 11.5, y: 240 },
    ]);
    expect(series.overRuns).toEqual([]);
  });

  test("a task over its estimate stays flat from the minute it is used up, its pieces around a break adding up", () => {
    // 1h estimate: 45m before lunch, then 15m more is all of it; the rest of the afternoon is over.
    const series = computeEstimateSeries(
      [piece("a", "11:45", "12:30", { estimate: 60, done: true }), piece("a", "13:15", "16:30", { estimate: 60, done: true })],
      false,
      evening,
    );
    // Bug caught: each piece measured against the whole estimate on its own (the afternoon would earn another 60).
    expect(series.estimated).toEqual([
      { x: 11.75, y: 0 },
      { x: 12.5, y: 45 },
      { x: 13.25, y: 45 },
      { x: 13.5, y: 60 },
      { x: 16.5, y: 60 },
    ]);
    expect(series.tracked.at(-1)).toEqual({ x: 16.5, y: 240 });
    expect(series.overRuns).toEqual([
      [
        { x: 13.5, y: 60 },
        { x: 16.5, y: 240 },
      ],
    ]);
  });

  test("time on earlier days counts against the estimate first; a task over it before the day earns nothing", () => {
    // Bug caught: the earlier time ignored, so each day starts with the whole estimate again.
    const series = computeEstimateSeries(
      [
        piece("a", "09:00", "10:00", { estimate: 120, usedBefore: 90 }),
        piece("b", "10:00", "11:00", { estimate: 60, usedBefore: 75 }),
      ],
      false,
      evening,
    );
    expect(series.estimated).toEqual([
      { x: 9, y: 0 },
      { x: 9.5, y: 30 },
      { x: 10, y: 30 },
      { x: 10, y: 30 },
      { x: 11, y: 30 },
    ]);
    expect(series.overRuns).toEqual([
      [
        { x: 9.5, y: 30 },
        { x: 10, y: 60 },
      ],
      [
        { x: 10, y: 60 },
        { x: 11, y: 120 },
      ],
    ]);
  });

  test("a finished task whose earlier days used part of its estimate steps up only to what was left", () => {
    // 2h, 1h 30m used before: 20m today leaves 10m unused. Bug caught: a step to the whole 2h.
    const series = computeEstimateSeries(
      [piece("a", "09:00", "09:20", { estimate: 120, usedBefore: 90, done: true })],
      false,
      evening,
    );
    expect(series.estimated.at(-1)!.y).toBeCloseTo(30, 6);
  });

  test("a task without an estimate rises with its time, and one not finished takes no step", () => {
    // Bug caught: unestimated work left out of estimated progress, which would open a gap the user cannot close.
    const series = computeEstimateSeries(
      [piece("a", "09:00", "10:00"), piece("b", "10:00", "10:30", { estimate: 120 })],
      false,
      evening,
    );
    expect(series.estimated).toEqual(series.tracked);
    expect(series.estimated.at(-1)).toEqual({ x: 10.5, y: 90 });
  });

  test("overlapping entries are laid end to end, so neither line counts the same time twice", () => {
    const series = computeEstimateSeries(
      [piece("a", "09:00", "10:00", { estimate: 30 }), piece("b", "09:30", "10:00", { estimate: 60 })],
      false,
      evening,
    );
    expect(series.tracked.at(-1)).toEqual({ x: 10.5, y: 90 });
    expect(series.estimated.at(-1)).toEqual({ x: 10.5, y: 60 });
  });

  test("today the running timer counts to now and turns over when it crosses its estimate; a past day ends at its last work", () => {
    const running = [piece("a", "09:00", "10:00", { estimate: 240, done: true }), piece("b", "10:00", null, { estimate: 30 })];
    const today = computeEstimateSeries(running, true, local("2026-01-05T11:00"));
    // Bug caught: the running timer earning its whole hour, or not counted at all.
    expect(today.tracked.at(-1)).toEqual({ x: 11, y: 120 });
    expect(today.estimated.at(-1)).toEqual({ x: 11, y: 270 });
    expect(today.overRuns).toEqual([
      [
        { x: 10.5, y: 90 },
        { x: 11, y: 120 },
      ],
    ]);
    // Seen on a later day, an entry still open has no length, and nothing runs on to now.
    const past = computeEstimateSeries(running, false, local("2026-01-05T11:00"));
    expect(past.tracked.at(-1)).toEqual({ x: 10, y: 60 });
    expect(past.estimated.at(-1)).toEqual({ x: 10, y: 240 });
  });

  test("today both lines run on, flat, to the time now", () => {
    const series = computeEstimateSeries([piece("a", "09:00", "10:00", { estimate: 120 })], true, local("2026-01-05T12:00"));
    expect([series.tracked.at(-1), series.estimated.at(-1)]).toEqual([
      { x: 12, y: 60 },
      { x: 12, y: 60 },
    ]);
  });
});

describe("steps of estimated progress", () => {
  const step = (taskId: string, x: string, from: number, to: number, estimate: number, left: number, tracked: number) => ({
    taskId,
    title: `Task ${taskId}`,
    x: at(x),
    from,
    to,
    estimateMinutes: estimate,
    leftMinutes: left,
    trackedMinutes: tracked,
  });

  test("a task finished under its estimate steps where it finished, by what it left unused, after its pieces", () => {
    // 4h task done in 2h 30m over two pieces. Bug caught: a step at its first piece's end, or by the whole estimate.
    const series = computeEstimateSeries(
      [
        piece("a", "09:00", "10:00", { estimate: 240, done: true }),
        piece("b", "10:00", "10:30"),
        piece("a", "10:30", "12:00", { estimate: 240, done: true }),
      ],
      false,
      evening,
    );
    expect(series.steps).toEqual([step("a", "12:00", 180, 270, 240, 240, 150)]);
    // The step is the line's: from and to are points on it.
    expect(series.estimated.filter((p) => p.x === at("12:00")).map((p) => p.y)).toEqual([180, 270]);
  });

  test("two tasks finished close together each have their step, in order", () => {
    const series = computeEstimateSeries(
      [piece("a", "09:00", "09:30", { estimate: 60, done: true }), piece("b", "09:30", "09:40", { estimate: 30, done: true })],
      false,
      evening,
    );
    // Bug caught: the second step folded into the first, or the first counted again.
    expect(series.steps).toEqual([step("a", "09:30", 30, 60, 60, 60, 30), step("b", "09:40", 70, 90, 30, 30, 10)]);
  });

  test("a task finished over several days steps only by what was left of its estimate", () => {
    // 2h, 1h 30m used before: 20m today leaves 10m. Bug caught: the step or its words against the whole 2h.
    const [only] = computeEstimateSeries(
      [piece("a", "09:00", "09:20", { estimate: 120, usedBefore: 90, done: true })],
      false,
      evening,
    ).steps;
    expect(only!.to - only!.from).toBeCloseTo(10, 6);
    expect(only!.leftMinutes).toBe(30);
    expect(only!.trackedMinutes).toBeCloseTo(20, 6);
  });

  test("no step without a finish under the estimate; a past day keeps its steps", () => {
    const over = [piece("a", "09:00", "11:00", { estimate: 60, done: true }), piece("b", "11:00", "11:30", { estimate: 60 })];
    // Bugs caught: a step for a task over its estimate or one not finished.
    expect(computeEstimateSeries(over, true, local("2026-01-05T12:00")).steps).toEqual([]);
    const under = [piece("a", "09:00", "09:30", { estimate: 60, done: true })];
    expect(computeEstimateSeries(under, false, local("2026-01-08T12:00")).steps).toEqual([
      step("a", "09:30", 30, 60, 60, 60, 30),
    ]);
  });
});

describe("gapBands", () => {
  test("shade estimates ahead and time over apart, split where the lines cross", () => {
    // Estimates 2h ahead at 10:00, then the time catches up at 12:00 and runs 2h over by 14:00.
    const tracked = [
      { x: 9, y: 0 },
      { x: 14, y: 300 },
    ];
    const estimated = [
      { x: 9, y: 0 },
      { x: 10, y: 60 },
      { x: 10, y: 180 },
      { x: 14, y: 180 },
    ];
    // Bug caught: one shape across the crossing, shaded as one side, or the step drawn as a slope.
    expect(gapBands(tracked, estimated)).toEqual([
      {
        kind: "ahead",
        // From the step at 10:00: before it the lines run together.
        points: [
          { x: 10, y: 180 },
          { x: 12, y: 180 },
          { x: 12, y: 180 },
          { x: 10, y: 60 },
        ],
      },
      {
        kind: "over",
        points: [
          { x: 12, y: 180 },
          { x: 14, y: 180 },
          { x: 14, y: 300 },
          { x: 12, y: 180 },
        ],
      },
    ]);
  });

  test("a step of the estimates while they are ahead goes straight up in the same shape", () => {
    // Two finishes under their estimates, at 10:00 and 11:00. Bug caught: the second step drawn as a slope.
    const tracked = [
      { x: 9, y: 0 },
      { x: 12, y: 180 },
    ];
    const estimated = [
      { x: 9, y: 0 },
      { x: 10, y: 60 },
      { x: 10, y: 120 },
      { x: 11, y: 180 },
      { x: 11, y: 240 },
      { x: 12, y: 240 },
    ];
    expect(gapBands(tracked, estimated)).toEqual([
      {
        kind: "ahead",
        points: [
          { x: 10, y: 120 },
          { x: 11, y: 180 },
          { x: 11, y: 240 },
          { x: 12, y: 240 },
          { x: 12, y: 180 },
          { x: 11, y: 120 },
          { x: 10, y: 60 },
        ],
      },
    ]);
  });

  test("lines that run together have nothing between them", () => {
    const line = [
      { x: 9, y: 0 },
      { x: 10, y: 60 },
    ];
    expect(gapBands(line, line)).toEqual([]);
  });
});

describe("ribbonBlocks", () => {
  const block = (kind: string, taskId: string | null, from: string, to: string) => ({
    kind,
    taskId,
    title: taskId === null ? "Break" : `Task ${taskId}`,
    from: at(from),
    to: at(to),
  });

  test("a piece splits where its estimate runs out, its pieces around a break adding up, with the break between", () => {
    // The README's 1h task: 45m before lunch, the last 15m of its estimate after it, then over.
    // Bugs caught: no split (all within, or all over), each piece measured alone (the afternoon within again), no break.
    expect(
      ribbonBlocks(
        [piece("a", "11:45", "12:30", { estimate: 60, done: true }), piece("a", "13:15", "16:30", { estimate: 60, done: true })],
        false,
        evening,
      ),
    ).toEqual([
      block("within", "a", "11:45", "12:30"),
      block("break", null, "12:30", "13:15"),
      block("within", "a", "13:15", "13:30"),
      block("over", "a", "13:30", "16:30"),
    ]);
  });

  test("a part of a piece under a minute joins the rest of the piece, so no sliver stands before its title", () => {
    // Bug caught: half a minute of estimate left when the piece starts draws its own block under the next one's title.
    expect(
      ribbonBlocks(
        [piece("a", "13:15", "16:30", { estimate: 60, usedBefore: 59.5 }), piece("b", "16:30", "17:30", { estimate: 59.5 })],
        false,
        evening,
      ),
    ).toEqual([block("over", "a", "13:15", "16:30"), block("within", "b", "16:30", "17:30")]);
  });

  test("a task over from earlier days is over from its start; one without an estimate is neither", () => {
    // Bugs caught: earlier days ignored (within at first), or a task without an estimate shown as within.
    expect(
      ribbonBlocks(
        [piece("a", "09:00", "10:00", { estimate: 60, usedBefore: 75 }), piece("b", "10:00", "11:00")],
        false,
        evening,
      ),
    ).toEqual([block("over", "a", "09:00", "10:00"), block("none", "b", "10:00", "11:00")]);
  });

  test("overlapping entries are laid end to end as on the lines, with no break between them", () => {
    expect(
      ribbonBlocks(
        [piece("a", "09:00", "10:00", { estimate: 120 }), piece("b", "09:30", "10:00", { estimate: 60 })],
        false,
        evening,
      ),
    ).toEqual([block("within", "a", "09:00", "10:00"), block("within", "b", "10:00", "10:30")]);
  });

  test("today the running piece ends now and turns over when it crosses its estimate; a later day shows no block for it", () => {
    const running = [piece("a", "09:00", "10:00", { estimate: 60, done: true }), piece("b", "10:30", null, { estimate: 30 })];
    // Bug caught: the running piece left out, or running on to now on a past day.
    expect(ribbonBlocks(running, true, local("2026-01-05T11:15"))).toEqual([
      block("within", "a", "09:00", "10:00"),
      block("break", null, "10:00", "10:30"),
      block("within", "b", "10:30", "11:00"),
      block("over", "b", "11:00", "11:15"),
    ]);
    expect(ribbonBlocks(running, false, local("2026-01-05T11:15"))).toEqual([block("within", "a", "09:00", "10:00")]);
  });
});

describe("average curve", () => {
  test("groups entries by local day, so work just after midnight counts as one day", () => {
    // 00:30 in Zurich is 23:30 UTC on the previous day.
    const entries: PlotEntry[] = [
      makeEntry("task-1", "2026-01-02T00:30", "2026-01-02T01:30"),
      makeEntry("task-2", "2026-01-02T09:00", "2026-01-02T10:00"),
    ];

    const average = computeAverageCurve(entries, zone);

    // One day with 120 minutes; two half-days would average to 60.
    expectNear(average.at(-1)!.y, 120);
  });
});

describe("pauseSpans", () => {
  test("are the gaps between tracked work; a change of task and the time after the last work are none", () => {
    const entries = [
      makeEntry("a", "2026-01-05T08:00", "2026-01-05T10:00"),
      // Started the instant a stopped: no pause.
      makeEntry("b", "2026-01-05T10:00", "2026-01-05T12:00"),
      makeEntry("a", "2026-01-05T12:45", "2026-01-05T15:00"),
      // Stopped and started within the same minute: too short to show.
      makeEntry("a", "2026-01-05T15:00:30", "2026-01-05T16:00"),
    ];
    expect(pauseSpans(entries, true, local("2026-01-05T17:00"))).toEqual([{ from: 12, to: 12.75 }]);
  });

  test("a day with one stretch of work, or none, has no pause", () => {
    const now = local("2026-01-05T17:00");
    expect([pauseSpans([makeEntry("a", "2026-01-05T08:00", "2026-01-05T10:00")], true, now), pauseSpans([], true, now)]).toEqual([
      [],
      [],
    ]);
  });
});
