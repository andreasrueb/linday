import { expect, test } from "bun:test";
import { mayCheck, readyVersion, restartRequest, teamIdOf, updatePolicy, type UpdateState } from "./updates";

const SIGNED = { packaged: true, feed: true, teamId: "ABCDE12345" };

test("only a packaged app with a feed and a Developer ID signature updates itself", () => {
  expect([
    updatePolicy(SIGNED),
    updatePolicy({ ...SIGNED, packaged: false }),
    updatePolicy({ ...SIGNED, feed: false }),
    updatePolicy({ ...SIGNED, teamId: null }),
  ]).toEqual([
    { _tag: "On" },
    { _tag: "Off", reason: "a development build" },
    { _tag: "Off", reason: "built without an update feed" },
    { _tag: "Off", reason: "not signed with a Developer ID" },
  ]);
});

test("the team is read from codesign's output; an ad hoc or missing signature has none", () => {
  // As `codesign -dv --verbose=2` prints them (on stderr) for a release and for `bun run package`.
  const release = [
    "Executable=/Applications/Linday.app/Contents/MacOS/Linday",
    "Identifier=dev.linday.app",
    "Authority=Developer ID Application: Someone (ABCDE12345)",
    "TeamIdentifier=ABCDE12345",
  ].join("\n");
  const local = [
    "Executable=/Applications/Linday.app/Contents/MacOS/Linday",
    "Identifier=Electron",
    "Signature=adhoc",
    "TeamIdentifier=not set",
  ].join("\n");
  expect([
    teamIdOf(release),
    teamIdOf(local),
    teamIdOf("/Applications/Linday.app: code object is not signed at all"),
  ]).toEqual(["ABCDE12345", null, null]);
});

const states: ReadonlyArray<UpdateState> = [
  { _tag: "Idle" },
  { _tag: "Checking" },
  { _tag: "Downloading", version: "0.3.0" },
  { _tag: "Ready", version: "0.3.0" },
  { _tag: "Failed" },
];

test("a check starts only while nothing is under way, and not once an update waits to be installed", () => {
  expect(states.map((state) => [state._tag, mayCheck(state)])).toEqual([
    ["Idle", true],
    ["Checking", false],
    ["Downloading", false],
    ["Ready", false],
    ["Failed", true],
  ]);
});

test("Restart now installs only a downloaded update; the window is offered only that one", () => {
  expect(states.map((state) => [state._tag, restartRequest(state), readyVersion(state)])).toEqual([
    ["Idle", "ignore", null],
    ["Checking", "ignore", null],
    ["Downloading", "ignore", null],
    ["Ready", "install", "0.3.0"],
    ["Failed", "ignore", null],
  ]);
});
