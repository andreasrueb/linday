import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import { formatElapsed, trayTitle } from "./running";

const zone = DateTime.zoneMakeNamedUnsafe("Europe/Zurich");
const at = (local: string) =>
  DateTime.toEpochMillis(DateTime.makeZonedUnsafe(local, { timeZone: zone, adjustForTimeZone: true }));

describe("trayTitle", () => {
  const running = { taskId: "a", title: "Write the report", runningSinceMs: 1_000_000, ticketKey: null };

  test("is empty while no timer runs", () => {
    expect(trayTitle(null, 5_000_000, zone)).toBe("");
  });

  test("shows the elapsed time and the title", () => {
    expect(trayTitle(running, 1_000_000 + 3_723_000, zone)).toBe(" 1:02:03  Write the report");
  });

  test("shows the ticket key instead of the title when the task mirrors a ticket", () => {
    expect(trayTitle({ ...running, ticketKey: "ENG-58" }, running.runningSinceMs + 5_000, zone)).toBe(" 0:00:05  ENG-58");
  });

  test("cuts a long title by characters, not UTF-16 units", () => {
    const title = `${"🙂".repeat(30)}`;
    expect(trayTitle({ ...running, title }, running.runningSinceMs, zone)).toBe(` 0:00:00  ${"🙂".repeat(23)}…`);
  });

  test("stops counting at the first midnight after the start, where linday stops the timer", () => {
    const lateStart = { ...running, runningSinceMs: at("2026-11-02T23:30") };
    expect([trayTitle(lateStart, at("2026-11-02T23:50"), zone), trayTitle(lateStart, at("2026-11-03T08:00"), zone)]).toEqual([
      " 0:20:00  Write the report",
      " 0:30:00  Write the report",
    ]);
  });
});

describe("formatElapsed", () => {
  test("rolls seconds and minutes over at 60", () => {
    expect([59_999, 60_000, 3_599_999, 3_600_000].map(formatElapsed)).toEqual([
      "0:00:59",
      "0:01:00",
      "0:59:59",
      "1:00:00",
    ]);
  });

  test("keeps counting hours past a day", () => {
    expect(formatElapsed(25 * 3_600_000)).toBe("25:00:00");
  });

  test("shows 0 when the start lies in the future", () => {
    expect(formatElapsed(-90_000)).toBe("0:00:00");
  });
});
