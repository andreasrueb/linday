import { expect, test } from "bun:test";
import { memoLast } from "./memo";

test("a derivation runs again only when one of its arguments is another value", () => {
  const runs: Array<string> = [];
  const total = memoLast((items: ReadonlyArray<number>, label: string) => {
    runs.push(label);
    return `${label} ${items.reduce((sum, n) => sum + n, 0)}`;
  });
  const items = [1, 2];
  const results = [
    total(items, "a"),
    total(items, "a"),
    // Equal contents, another array: read anew, so derived anew.
    total([1, 2], "a"),
    total(items, "b"),
    total([...items, 3], "b"),
  ];
  expect({ results, runs }).toEqual({ results: ["a 3", "a 3", "a 3", "b 3", "b 6"], runs: ["a", "a", "b", "b"] });
});
