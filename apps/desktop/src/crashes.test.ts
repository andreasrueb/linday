import { describe, expect, test } from "bun:test";
import { afterRendererGone, type CrashDecision } from "./crashes";

/** Crashes at the given seconds, one after the other, and what was decided after each. */
const crashesAt = (seconds: ReadonlyArray<number>) => {
  let crashes: ReadonlyArray<number> = [];
  const decisions: Array<CrashDecision | null> = [];
  for (const second of seconds) {
    const decision = afterRendererGone(crashes, "crashed", second * 1000);
    decisions.push(decision);
    if (decision !== null) crashes = decision.crashes;
  }
  return decisions;
};

describe("afterRendererGone", () => {
  test("ignores a clean exit, which is no crash", () => {
    expect(afterRendererGone([1_000], "clean-exit", 2_000)).toBe(null);
  });

  test("loads the page again after each of three crashes within a minute, but not after a fourth", () => {
    expect(crashesAt([0, 10, 20, 30])).toEqual([
      { crashes: [0], reload: true },
      { crashes: [0, 10_000], reload: true },
      { crashes: [0, 10_000, 20_000], reload: true },
      { crashes: [0, 10_000, 20_000, 30_000], reload: false },
    ]);
  });

  test("forgets crashes older than a minute, so a page that crashes now and then always comes back", () => {
    expect(crashesAt([0, 10, 20, 60, 75])).toEqual([
      { crashes: [0], reload: true },
      { crashes: [0, 10_000], reload: true },
      { crashes: [0, 10_000, 20_000], reload: true },
      { crashes: [10_000, 20_000, 60_000], reload: true },
      { crashes: [20_000, 60_000, 75_000], reload: true },
    ]);
  });

  test("counts every other way the renderer can go as a crash", () => {
    const reasons = [
      "abnormal-exit",
      "killed",
      "crashed",
      "oom",
      "launch-failed",
      "integrity-failure",
      "memory-eviction",
    ] as const;
    expect(reasons.map((reason) => afterRendererGone([], reason, 5_000))).toEqual(
      reasons.map(() => ({ crashes: [5_000], reload: true })),
    );
  });
});
