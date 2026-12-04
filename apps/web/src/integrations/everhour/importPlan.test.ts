import { expect, test } from "bun:test";
import type { WorkdayPlan } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import { type DayTotal, lastImportDay, layoutDay } from "./importPlan";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");
const at = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: zone, adjustForTimeZone: true }));
const H = 3600;

const DAY = "2026-06-03";
const plan: WorkdayPlan = {
  startMinutes: 8 * 60,
  endMinutes: 16 * 60 + 45,
  targetMinutes: 480,
  pause: { startMinutes: 12 * 60, endMinutes: 12 * 60 + 45 },
};

/** The entries as `task from–to` in local time, or `task +duration` for duration-only ones. */
const shown = (entries: ReturnType<typeof layoutDay>) =>
  entries.map(({ id, taskId, time }) => {
    if (time._tag === "Duration") return `${id} ${taskId} +${time.durationMs / 1000}s`;
    const clock = (ms: number) => DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(ms, { timeZone: zone })).slice(11, 19);
    return `${id} ${taskId} ${clock(time.startedAtMs)}-${clock(time.endedAtMs)}`;
  });

const lay = (day: string, totals: ReadonlyArray<DayTotal>, dayPlan: WorkdayPlan | null, startMinutes = 9 * 60) =>
  layoutDay({ importId: "i1", day, totals, plan: dayPlan, startMinutes, zone });

const sums = (entries: ReturnType<typeof layoutDay>) => {
  const total = new Map<string, number>();
  for (const { taskId, time } of entries) {
    const ms = time._tag === "Duration" ? time.durationMs : time.endedAtMs - time.startedAtMs;
    total.set(taskId, (total.get(taskId) ?? 0) + ms);
  }
  return Object.fromEntries(total);
};

test("tasks go back to back from the usual start, most time first, around the usual break, to the second", () => {
  const entries = lay(
    DAY,
    [
      { everhourTaskId: "ev:c", taskId: "c", seconds: 1801 },
      { everhourTaskId: "ev:b", taskId: "b", seconds: H },
      { everhourTaskId: "ev:zero", taskId: "zero", seconds: 0 },
      { everhourTaskId: "ev:a", taskId: "a", seconds: 3.5 * H },
    ],
    plan,
  );
  expect(shown(entries)).toEqual([
    `everhour:import:i1:ev:a:${DAY}:0 a 08:00:00-11:30:00`,
    `everhour:import:i1:ev:b:${DAY}:0 b 11:30:00-12:00:00`,
    `everhour:import:i1:ev:b:${DAY}:1 b 12:45:00-13:15:00`,
    `everhour:import:i1:ev:c:${DAY}:0 c 13:15:00-13:45:01`,
  ]);
});

test("equal totals go by Everhour task id, whatever order Everhour answers in", () => {
  const totals = [
    { everhourTaskId: "ev:2", taskId: "second", seconds: H },
    { everhourTaskId: "ev:1", taskId: "first", seconds: H },
  ];
  expect([shown(lay(DAY, totals, null)), shown(lay(DAY, totals.toReversed(), null))]).toEqual([
    [`everhour:import:i1:ev:1:${DAY}:0 first 09:00:00-10:00:00`, `everhour:import:i1:ev:2:${DAY}:0 second 10:00:00-11:00:00`],
    [`everhour:import:i1:ev:1:${DAY}:0 first 09:00:00-10:00:00`, `everhour:import:i1:ev:2:${DAY}:0 second 10:00:00-11:00:00`],
  ]);
});

test("a day without hours starts at the schedule's usual start and has no break", () => {
  const saturday = "2026-06-06";
  expect(shown(lay(saturday, [{ everhourTaskId: "ev:a", taskId: "a", seconds: 5 * H }], null, 7 * 60 + 30))).toEqual([
    `everhour:import:i1:ev:a:${saturday}:0 a 07:30:00-12:30:00`,
  ]);
});

test("a day longer than planned runs past its usual end, and what would cross midnight stays on the day as a duration", () => {
  const entries = lay(
    DAY,
    [
      { everhourTaskId: "ev:a", taskId: "a", seconds: 12 * H },
      { everhourTaskId: "ev:b", taskId: "b", seconds: 4 * H },
      { everhourTaskId: "ev:c", taskId: "c", seconds: 1 * H },
    ],
    plan,
  );
  expect({ shown: shown(entries), sums: sums(entries) }).toEqual({
    shown: [
      `everhour:import:i1:ev:a:${DAY}:0 a 08:00:00-12:00:00`,
      `everhour:import:i1:ev:a:${DAY}:1 a 12:45:00-20:45:00`,
      `everhour:import:i1:ev:b:${DAY}:0 b 20:45:00-00:00:00`,
      `everhour:import:i1:ev:b:${DAY}:1 b +2700s`,
      `everhour:import:i1:ev:c:${DAY}:0 c +3600s`,
    ],
    sums: { a: 12 * H * 1000, b: 4 * H * 1000, c: H * 1000 },
  });
});

test("on daylight-saving days the pieces are real hours: 22 of them fit after 1:00 in March, 24 in October", () => {
  const march = "2026-03-29";
  const october = "2026-10-25";
  const early = { ...plan, startMinutes: 60, pause: null };
  const long = [{ everhourTaskId: "ev:a", taskId: "a", seconds: 23 * H }];
  const marchEntries = lay(march, long, early);
  const octoberEntries = lay(october, long, early);
  expect({
    march: marchEntries.map((entry) => entry.time),
    october: octoberEntries.map((entry) => entry.time),
    sums: [sums(marchEntries), sums(octoberEntries)],
  }).toEqual({
    march: [
      { _tag: "Interval", startedAtMs: at(`${march}T01:00`), endedAtMs: at("2026-03-30T00:00") },
      { _tag: "Duration", day: march, durationMs: H * 1000 },
    ],
    october: [{ _tag: "Interval", startedAtMs: at(`${october}T01:00`), endedAtMs: at(`${october}T23:00`) }],
    sums: [{ a: 23 * H * 1000 }, { a: 23 * H * 1000 }],
  });
});

test("the import ends before the earliest day with time in linday and before the days the pull reads", () => {
  expect([
    lastImportDay("2026-11-18", null),
    lastImportDay("2026-11-18", "2026-10-02"),
    lastImportDay("2026-11-18", "2026-11-25"),
    lastImportDay("2026-11-18", "2026-11-18"),
  ]).toEqual(["2026-11-17", "2026-10-01", "2026-11-17", "2026-11-17"]);
});
