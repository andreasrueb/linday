import { expect, test } from "bun:test";
import { formatMs } from "./format";
import { elapsedSince, EVERY_MINUTE, nextTick, type Tick } from "./tick";

const START = 1_000_000_500;

/** The times read for `tick` from `nowMs` on, while before `endMs`. */
const ticksFrom = (nowMs: number, endMs: number, tick: Tick): ReadonlyArray<number> => {
  const ticks: number[] = [];
  for (let at = nextTick(nowMs, tick); at !== null && at < endMs; at = nextTick(at, tick)) ticks.push(at);
  return ticks;
};

test("an elapsed time is read each time its text changes, and only then: by the second in its first minute", () => {
  const firstReadMs = START + 30_250;
  const ticks = ticksFrom(firstReadMs, START + 5 * 60_000, elapsedSince(START));
  expect(ticks.length).toBe(29 + 4);
  const texts = [firstReadMs, ...ticks].map((at) => formatMs(at - START));
  expect(new Set(texts).size).toBe(texts.length);
  // The text one millisecond before each read is the one shown since the read before.
  expect(ticks.map((at) => formatMs(at - 1 - START))).toEqual(texts.slice(0, -1));
});

test("the clock's whole minutes", () => {
  expect(ticksFrom(120_000 + 59_999, 300_001, EVERY_MINUTE)).toEqual([180_000, 240_000, 300_000]);
});

test("nothing is read before `from`, and the last read is at `until`", () => {
  const offer = { since: START, from: START + 60_000, until: START + 150_000 };
  expect(ticksFrom(START + 1_000, START + 600_000, offer).map((at) => at - START)).toEqual([60_000, 120_000, 150_000]);
  expect(nextTick(START + 150_000, offer)).toBe(null);
  const expiry = { since: START, from: START + 3_600_000, until: START + 3_600_000 };
  expect(ticksFrom(START + 1_000, START + 7_200_000, expiry).map((at) => at - START)).toEqual([3_600_000]);
});
