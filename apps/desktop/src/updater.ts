import { autoUpdater as nativeUpdater } from "electron";
import electronUpdater from "electron-updater";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { type Build, CHECK_EVERY, mayCheck, restartRequest, teamIdOf, type UpdateState } from "./updates";

/**
 * What decides whether this app may update itself (`updatePolicy`): packaged,
 * with the feed electron-builder writes for a `publish` config, and signed
 * with a Developer ID. `codesign` is asked only for a packaged app with a feed.
 */
export const readBuild = (packaged: boolean): Promise<Build> => {
  const feed = packaged && existsSync(path.join(process.resourcesPath, "app-update.yml"));
  if (!feed) return Promise.resolve({ packaged, feed, teamId: null });
  // process.execPath is Linday.app/Contents/MacOS/Linday.
  const bundle = path.resolve(process.execPath, "..", "..", "..");
  return new Promise((resolve) => {
    execFile("/usr/bin/codesign", ["-dv", "--verbose=2", bundle], (_error, stdout, stderr) =>
      resolve({ packaged, feed, teamId: teamIdOf(`${stdout}\n${stderr}`) }),
    );
  });
};

export interface Updater {
  /** The update ready to install, if any. */
  readonly state: () => UpdateState;
  /** Installs a downloaded update through the app's normal quit and starts the app again. */
  readonly restart: () => void;
}

/**
 * Looks for an update on GitHub Releases (`publish` in electron-builder.yml)
 * at once and every few hours, downloads it in the background and installs it
 * when the app quits. `beforeQuit` runs before the restart a user asks for,
 * so the window closes as it does on a normal quit.
 */
export function startUpdater(options: {
  readonly onReady: (version: string) => void;
  readonly beforeQuit: () => void;
}): Updater {
  let state: UpdateState = { _tag: "Idle" };
  // Read here, not at import: electron-updater makes its updater on first use.
  const { autoUpdater } = electronUpdater;

  autoUpdater.logger = null;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on("checking-for-update", () => {
    state = { _tag: "Checking" };
  });
  autoUpdater.on("update-not-available", () => {
    state = { _tag: "Idle" };
  });
  autoUpdater.on("update-available", (info) => {
    state = { _tag: "Downloading", version: info.version };
  });
  autoUpdater.on("update-downloaded", (info) => {
    state = { _tag: "Ready", version: info.version };
    options.onReady(info.version);
  });
  autoUpdater.on("error", () => {
    // A failed check or download is tried again at the next check; a downloaded update stays.
    if (state._tag !== "Ready") state = { _tag: "Failed" };
  });
  // Squirrel.Mac closes the windows before it quits to install.
  nativeUpdater.on("before-quit-for-update", options.beforeQuit);

  const check = Effect.sync(() => {
    // A failure is also reported by the "error" event.
    if (mayCheck(state)) autoUpdater.checkForUpdates().catch(() => undefined);
  });
  Effect.runFork(Effect.repeat(check, Schedule.spaced(CHECK_EVERY)));

  return {
    state: () => state,
    restart: () => {
      if (restartRequest(state) !== "install") return;
      options.beforeQuit();
      autoUpdater.quitAndInstall();
    },
  };
}
