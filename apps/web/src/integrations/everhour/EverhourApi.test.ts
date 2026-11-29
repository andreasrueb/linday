import { expect, test } from "bun:test";
import { errorOf } from "./EverhourApi";

const plain = (status: number, json: unknown) => {
  const error = errorOf(status, json);
  return { reason: error.reason, message: error.message };
};

// The bodies Everhour answered on 2026-11-29.
test("a refusal is told apart by Everhour's own words: a day closed by the team's policy, a lock, anything else", () => {
  expect([
    plain(400, {
      code: 400,
      message: "Bad Request",
      errors: { date: "This time entry is too old for editing according to your team policy" },
    }),
    plain(400, { code: 400, message: "This time is locked, check team permissions." }),
    plain(400, { code: 400, message: "You can’t manipulate time in completed tasks per your team policy." }),
    plain(400, { code: 400, message: "Bad Request", errors: { time: "Time must be positive" } }),
    plain(404, "Not Found"),
  ]).toEqual([
    { reason: "dateLocked", message: "This time entry is too old for editing according to your team policy" },
    { reason: "locked", message: "This time is locked, check team permissions." },
    { reason: "rejected", message: "You can’t manipulate time in completed tasks per your team policy." },
    { reason: "rejected", message: "Time must be positive" },
    { reason: "rejected", message: "HTTP 404" },
  ]);
});
