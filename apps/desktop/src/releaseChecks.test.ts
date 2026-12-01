import { expect, test } from "bun:test";
import { RELEASE_SECRETS, releaseProblems, testCodeIn } from "./releaseChecks";

const secrets = Object.fromEntries(RELEASE_SECRETS.map((name) => [name, "set"]));

test("a release builds only from the tag of its version, with every secret and no test variable", () => {
  expect([
    releaseProblems({ tag: "v0.3.0", version: "0.3.0", env: secrets }),
    releaseProblems({ tag: "v0.3.1", version: "0.3.0", env: secrets }),
    releaseProblems({ tag: undefined, version: "0.3.0", env: secrets }),
    releaseProblems({ tag: "v0.3.0-beta", version: "0.3.0-beta", env: secrets }),
    releaseProblems({ tag: "v0.3.0", version: "0.3.0", env: { ...secrets, CSC_LINK: "", APPLE_API_ISSUER: undefined } }),
    releaseProblems({ tag: "v0.3.0", version: "0.3.0", env: { ...secrets, LINDAY_E2E: "0", VITE_LINDAY_E2E_UPGRADE: "1" } }),
  ]).toEqual([
    [],
    ["The tag v0.3.1 is not v0.3.0, the version in apps/desktop/package.json."],
    ["The tag (none) is not v0.3.0, the version in apps/desktop/package.json."],
    ["The version 0.3.0-beta in apps/desktop/package.json is not MAJOR.MINOR.PATCH."],
    ["CSC_LINK is missing.", "APPLE_API_ISSUER is missing."],
    ["VITE_LINDAY_E2E_UPGRADE is set: it makes a test build.", "LINDAY_E2E is set: it makes a test build."],
  ]);
});

test("the upgrade test's migration and the main process's test hooks are found in built files", () => {
  expect(
    testCodeIn([
      { path: "renderer/assets/index.js", text: "yield* sql`CREATE TABLE e2e_upgrade (id INTEGER PRIMARY KEY)`" },
      { path: "main.js", text: "Object.assign(globalThis, { lindayTray: {} }); process.env.LINDAY_E2E_RENDERER" },
      { path: "preload.cjs", text: 'contextBridge.exposeInMainWorld("lindayDesktop", {})' },
    ]),
  ).toEqual([
    { path: "renderer/assets/index.js", marker: "e2e_upgrade" },
    { path: "main.js", marker: "lindayTray" },
    { path: "main.js", marker: "LINDAY_E2E_RENDERER" },
  ]);
});
