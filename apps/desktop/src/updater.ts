import { autoUpdater as nativeUpdater } from "electron";
import electronUpdater from "electron-updater";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { updateSession } from "./updateSession";
import { type Build, CHECK_EVERY, teamIdOf, type UpdateState } from "./updates";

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
export function startUpdater(options: { readonly onReady: (version: string) => void; readonly beforeQuit: () => void }): Updater {
  const { autoUpdater } = electronUpdater;
  autoUpdater.logger = null;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  const session = updateSession({
    latest: async () => {
      const result = await autoUpdater.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : null;
    },
    download: () => autoUpdater.downloadUpdate(),
    install: () => autoUpdater.quitAndInstall(),
    onReady: options.onReady,
  });

  // electron-updater announces its ZIP before the native updater accepts it.
  // It also forwards native errors, including those after downloadUpdate resolves.
  autoUpdater.on("error", session.failed);
  nativeUpdater.on("update-downloaded", session.verified);
  nativeUpdater.on("before-quit-for-update", options.beforeQuit);

  Effect.runFork(Effect.repeat(Effect.promise(session.check), Schedule.spaced(CHECK_EVERY)));
  return session;
}
