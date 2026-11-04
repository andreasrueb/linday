import { describe, expect, test } from "bun:test";
import { formatElapsed, trayTitle } from "./running";

describe("trayTitle", () => {
  const running = { taskId: "a", title: "Write the report", runningSinceMs: 1_000_000, ticketKey: null };

  test("is empty while no timer runs", () => {
    expect(trayTitle(null, 5_000_000)).toBe("");
  });

  test("shows the elapsed time and the title", () => {
    expect(trayTitle(running, 1_000_000 + 3_723_000)).toBe(" 1:02:03  Write the report");
  });

  test("shows the ticket key instead of the title when the task mirrors a ticket", () => {
    expect(trayTitle({ ...running, ticketKey: "ENG-58" }, running.runningSinceMs + 5_000)).toBe(" 0:00:05  ENG-58");
  });

  test("cuts a long title by characters, not UTF-16 units", () => {
    const title = `${"🙂".repeat(30)}`;
    expect(trayTitle({ ...running, title }, running.runningSinceMs)).toBe(` 0:00:00  ${"🙂".repeat(23)}…`);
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
