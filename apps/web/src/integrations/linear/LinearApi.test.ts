import { expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { LinearApi, linearErrorMessages, RATE_LIMIT_BACKOFF_MS, retryAfterMs } from "./LinearApi";

const NOW = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-03T09:00:00Z"));

/** Linear answering every request with `status`, `headers` and `body`. */
const answering = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  LinearApi.layer.pipe(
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

/** The error of asking for the viewer, as reason, message and wait. */
const viewerError = (layer: Layer.Layer<LinearApi>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const error = yield* Effect.flip((yield* LinearApi).viewer(Redacted.make("lin_api_key")));
      return { reason: error.reason, message: error.message, retryAfterMs: error.retryAfterMs };
    }).pipe(Effect.provide(Layer.merge(layer, TestClock.layer())), Effect.scoped),
  );

test("a wrong key, a key without access and a rate limit each say what to do", async () => {
  expect(await viewerError(answering(401, { errors: [{ message: "Authentication required" }] }))).toEqual({
    reason: "unauthorized",
    message: linearErrorMessages.unauthorized,
    retryAfterMs: undefined,
  });
  // Linear's code on HTTP 200 counts like the status.
  expect(
    (await viewerError(answering(200, { errors: [{ message: "x", extensions: { code: "AUTHENTICATION_ERROR" } }] }))).reason,
  ).toBe("unauthorized");
  expect(await viewerError(answering(403, { errors: [{ message: "Forbidden" }] }))).toEqual({
    reason: "forbidden",
    message: linearErrorMessages.forbidden,
    retryAfterMs: undefined,
  });
  expect(await viewerError(answering(429, {}, { "retry-after": "120" }))).toEqual({
    reason: "rateLimited",
    message: "Linear asks linday to slow down. It tries again in 2 min.",
    retryAfterMs: 120_000,
  });
  // Without a wait from Linear, linday waits its own.
  expect(await viewerError(answering(400, { errors: [{ message: "x", extensions: { code: "RATELIMITED" } }] }))).toEqual({
    reason: "rateLimited",
    message: linearErrorMessages.rateLimited(RATE_LIMIT_BACKOFF_MS),
    retryAfterMs: undefined,
  });
  expect((await viewerError(answering(503, {}))).reason).toBe("unavailable");
});

test("Retry-After is read in seconds or as a date, and ignored when it is neither", () => {
  expect(retryAfterMs("30", NOW)).toBe(30_000);
  expect(retryAfterMs("Tue, 03 Nov 2026 09:01:30 GMT", NOW)).toBe(90_000);
  expect(retryAfterMs("Tue, 03 Nov 2026 08:00:00 GMT", NOW)).toBe(0);
  expect(retryAfterMs("soon", NOW)).toBe(undefined);
  expect(retryAfterMs(undefined, NOW)).toBe(undefined);
});
