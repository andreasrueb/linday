import { expect, test } from "bun:test";
import { pulledBy } from "./integrationNames";

test("only an entry an integration pulled names it: not linday's own, not an integration that pulls no time", () => {
  expect([
    pulledBy("everhour:ev:241:2026-11-12"),
    pulledBy("entry-1"),
    pulledBy("linear:issue-1"),
    pulledBy("everhourish:1"),
  ]).toEqual(["Everhour", null, null, null]);
});
