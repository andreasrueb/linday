import * as Schema from "effect/Schema";

/**
 * The rules of the app's own updates, without Electron: whether this build may
 * update itself, when it looks for an update, and what it tells the window.
 * `updater.ts` carries them out with electron-updater.
 */

/** How often a running app looks for an update again; it also looks once at launch. */
export const CHECK_EVERY = "4 hours";

/** What decides whether a build may update itself. */
export interface Build {
  /** `app.isPackaged`: false while developing and in the Electron tests of the built app. */
  readonly packaged: boolean;
  /** Whether electron-builder wrote `app-update.yml` (the feed) into the app's resources. */
  readonly feed: boolean;
  /** The Developer ID team the app is signed by (`codesign`), `null` when unsigned or signed ad hoc. */
  readonly teamId: string | null;
}

export type UpdatePolicy = { readonly _tag: "On" } | { readonly _tag: "Off"; readonly reason: string };

/**
 * Only a packaged app signed with a Developer ID looks for updates. macOS
 * (Squirrel.Mac) installs an update only if it is signed like the running
 * app, so an unsigned build would download every release and fail to install
 * it; a development build has no release to compare with.
 */
export function updatePolicy(build: Build): UpdatePolicy {
  if (!build.packaged) return { _tag: "Off", reason: "a development build" };
  if (!build.feed) return { _tag: "Off", reason: "built without an update feed" };
  if (build.teamId === null) return { _tag: "Off", reason: "not signed with a Developer ID" };
  return { _tag: "On" };
}

/**
 * The team of a signature, from what `codesign -dv` prints: `TeamIdentifier=ABCDE12345`,
 * or `TeamIdentifier=not set` for an unsigned or ad hoc signed app.
 */
export function teamIdOf(codesignOutput: string): string | null {
  const match = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(codesignOutput);
  return match === null ? null : match[1]!;
}

/** Where the app is with its own update. */
export type UpdateState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Checking" }
  | { readonly _tag: "Downloading"; readonly version: string }
  /** Downloaded: installed when the app quits, or on "Restart now". */
  | { readonly _tag: "Ready"; readonly version: string }
  | { readonly _tag: "Failed" };

/**
 * A check starts only while nothing is under way. Once an update is
 * downloaded the app stops looking: it is installed at the next quit, and a
 * newer release is found after that.
 */
export function mayCheck(state: UpdateState): boolean {
  return state._tag === "Idle" || state._tag === "Failed";
}

/** The version the window may offer to restart for, or `null`. */
export function readyVersion(state: UpdateState): string | null {
  return state._tag === "Ready" ? state.version : null;
}

/**
 * What a "Restart now" from the window does. The app never restarts on its
 * own: an update waits for the user's quit, or for this request, and both go
 * through the app's normal quit, which keeps a running timer running (it is
 * saved with its start, and the app picks it up again after the restart).
 * A request without a downloaded update does nothing.
 */
export function restartRequest(state: UpdateState): "install" | "ignore" {
  return state._tag === "Ready" ? "install" : "ignore";
}

/** What the window learns about an update (`Channels.updateReady`, `Channels.updateStatus`). */
export const UpdateReady = Schema.Struct({ version: Schema.String });
export type UpdateReady = typeof UpdateReady.Type;

/** "Restart now" carries no payload; anything else is refused. */
export const RestartRequest = Schema.Undefined;
