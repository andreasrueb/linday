import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { EverhourApi, type EverhourError, errorOf, normalizeRecord, retryAfterMs } from "./EverhourApi";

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

/** The API over a server that answers every request with `status`, `headers` and `body`. */
const answering = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  EverhourApi.layer.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } }),
            ),
          ),
        ),
      ),
    ),
  );

const KEY = Redacted.make("everhour_test_key");

const failure = <A>(
  status: number,
  call: (api: typeof EverhourApi.Service) => Effect.Effect<A, EverhourError>,
  headers?: Record<string, string>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(call(yield* EverhourApi));
      return { reason: error.reason, message: error.message, retryAfterMs: error.retryAfterMs };
    }).pipe(Effect.provide(answering(status, { code: status, message: "Access denied" }, headers))),
  );

test("a wrong key, access denied and too many requests each say what to do", async () => {
  const records = (api: typeof EverhourApi.Service) => api.records(KEY, 7, "2026-11-12", "2026-11-12");
  expect([
    await failure(401, records),
    await failure(403, records),
    // Any valid key may read its own user: a 403 there is a wrong key.
    await failure(403, (api) => api.me(KEY)),
    await failure(429, records, { "retry-after": "120" }),
    await failure(429, records),
  ]).toEqual([
    {
      reason: "unauthorized",
      message:
        "Everhour did not accept the API key. Copy it again from Everhour (Settings, My profile), then disconnect and connect with it.",
      retryAfterMs: undefined,
    },
    {
      reason: "forbidden",
      message:
        "Everhour denied access (403). If your API key was changed or revoked, disconnect and connect with the new one; otherwise your Everhour role does not allow this.",
      retryAfterMs: undefined,
    },
    { reason: "unauthorized", message: "Everhour did not accept the API key.", retryAfterMs: undefined },
    {
      reason: "unavailable",
      message: "Everhour asks Linday to send fewer requests (429). Linday tries again in 2 min.",
      retryAfterMs: 120_000,
    },
    {
      reason: "unavailable",
      message: "Everhour asks Linday to send fewer requests (429). Linday tries again later.",
      retryAfterMs: undefined,
    },
  ]);
});

test("Retry-After is read as seconds or a date, never as more than an hour or less than nothing", () => {
  const now = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-12T10:00:00Z"));
  expect([
    retryAfterMs("30", now),
    retryAfterMs("Thu, 12 Nov 2026 10:05:00 GMT", now),
    retryAfterMs("Thu, 12 Nov 2026 09:00:00 GMT", now),
    retryAfterMs("86400", now),
    retryAfterMs("soon", now),
    retryAfterMs(undefined, now),
  ]).toEqual([30_000, 300_000, 0, 3_600_000, null, null]);
});

test("a record without history is read as history unknown, not as none", () => {
  const record = { id: 1, time: 600, date: "2026-11-12", task: { id: "ev:241" } };
  expect([
    normalizeRecord(record).history,
    normalizeRecord({ ...record, history: null }).history,
    normalizeRecord({ ...record, history: [] }).history,
  ]).toEqual([null, null, []]);
});
