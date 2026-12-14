import {
  app,
  BrowserWindow,
  ipcMain,
  type IpcMainInvokeEvent,
  Menu,
  nativeImage,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from "electron";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { BackupRequest, backupStatus, FolderRequest, writeBackup } from "./backups";
import { Channels } from "./channels";
import { afterRendererGone } from "./crashes";
import { startUpdater, readBuild, type Updater } from "./updater";
import { readyVersion, RestartRequest, updatePolicy } from "./updates";
import {
  API_ORIGINS,
  APP_ORIGIN,
  APP_SCHEME,
  contentSecurityPolicy,
  devUrlOf,
  isAllowedAppUrl,
  routeRendererRequest,
} from "./security";
import { type ContinueOffer, ContinueReport, RunningReport, shortTitle, trayTitle, type RunningTimer } from "./running";

/**
 * The packaged app serves the web build from app://linday. A standard, secure
 * scheme gives it a fixed origin, and with it a persistent OPFS database, in
 * every release. In development (LINDAY_DEV_URL, honoured only when the app is
 * not packaged) the window loads the Vite server instead, whose origin keeps
 * its own data.
 */
const DEV_URL = devUrlOf({ packaged: app.isPackaged, devUrl: process.env.LINDAY_DEV_URL });
const START_URL = DEV_URL ?? `${APP_ORIGIN}/today`;
/**
 * The web build to serve. The desktop upgrade test (e2e/upgrade.spec.ts) serves
 * another build at the same origin, to open the same data with it; only in the
 * test build (`LINDAY_TEST_HOOKS`), never a packaged app.
 */
const RENDERER_DIR =
  LINDAY_TEST_HOOKS && !app.isPackaged && process.env.LINDAY_E2E_RENDERER
    ? path.resolve(process.env.LINDAY_E2E_RENDERER)
    : path.join(import.meta.dirname, "renderer");
const RESOURCES_DIR = path.join(import.meta.dirname, "..", "resources");

// Before `ready`: the data directory decides the single instance lock too.
if (process.env.LINDAY_USER_DATA) app.setPath("userData", process.env.LINDAY_USER_DATA);
else if (DEV_URL) app.setPath("userData", path.join(app.getPath("appData"), "Linday Dev"));

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

const CSP = contentSecurityPolicy(API_ORIGINS);

/** A file of the web build, with the Content-Security-Policy; no body for HEAD. */
const serveFile = async (file: string, method: string): Promise<Response> => {
  const response = await net.fetch(pathToFileURL(file).toString());
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CSP);
  return new Response(method === "HEAD" ? null : response.body, { status: response.status, headers });
};

/** A file of the web build; client routes (no file extension) get index.html. */
const serveRenderer = (request: Request): Promise<Response> | Response => {
  const route = routeRendererRequest(RENDERER_DIR, request.method, request.url);
  if (route._tag === "Refuse") return new Response(null, { status: route.status });
  if (existsSync(route.file) && statSync(route.file).isFile()) return serveFile(route.file, request.method);
  if (route.orIndex) return serveFile(path.join(RENDERER_DIR, "index.html"), request.method);
  return new Response(null, { status: 404 });
};

/**
 * The app asks for no permission (camera, microphone, location,
 * notifications, ...), so every request and check is denied, and no page may
 * embed a <webview>.
 */
const denyPermissions = () => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
};
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let running: RunningTimer | null = null;
let offer: ContinueOffer | null = null;
let quitting = false;
/** When the window's renderer last crashed, as `afterRendererGone` keeps them. */
let crashes: ReadonlyArray<number> = [];

const showWindow = () => {
  if (window === null) return;
  // A page that kept crashing, and so was not loaded again, is when the user asks for the window.
  if (window.webContents.isCrashed()) window.webContents.reload();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
};

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Linday",
    // The web app's top bar is the title bar; it leaves room for the window buttons.
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.once("ready-to-show", () => win.show());
  // The Electron tests drive the window through the DevTools protocol only.
  // Their windows open in parallel, and macOS sends a window that appears or
  // reorders under the real pointer a move to wherever that pointer is: a
  // hover submenu ("Plan for") then closes under the test. In the test build
  // the window takes no mouse input from the system.
  if (LINDAY_TEST_HOOKS) win.setIgnoreMouseEvents(true);

  // Closing hides the window: the renderer holds the database and keeps the
  // menu bar timer up to date, so it runs until the app quits.
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppUrl(START_URL, url)) event.preventDefault();
  });

  // The renderer holds the database and is the menu bar's only source. When it
  // crashes, the menu bar forgets the timer at once (it would keep counting,
  // and Pause would go to a dead page), and the page loads again, which
  // reports the timer anew, unless it keeps crashing.
  win.webContents.on("render-process-gone", (_event, details) => {
    if (quitting) return;
    const decision = afterRendererGone(crashes, details.reason, Effect.runSync(Clock.currentTimeMillis));
    if (decision === null) return;
    crashes = decision.crashes;
    running = null;
    offer = null;
    buildTrayMenu();
    Effect.runSync(renderTray);
    if (decision.reload) win.webContents.reload();
  });

  void win.loadURL(START_URL);
  return win;
};

// The zone is read each time: the app runs for weeks, across journeys and changes of the system's zone.
const renderTray = Effect.map(Clock.currentTimeMillis, (nowMs) =>
  tray?.setTitle(trayTitle(running, nowMs, DateTime.zoneMakeLocal()), { fontType: "monospacedDigit" }),
);

let trayMenu: Menu | null = null;

const buildTrayMenu = () => {
  const timer = running;
  const paused = offer;
  trayMenu = Menu.buildFromTemplate([
    ...(timer === null
      ? [
          { label: "No timer running", enabled: false },
          // For an hour after a pause: the task that was stopped.
          ...(paused === null
            ? []
            : [
                {
                  id: "continue",
                  label: `Continue ${shortTitle(paused.name)}`,
                  click: () => window?.webContents.send(Channels.resume, paused.taskId),
                },
              ]),
        ]
      : [
          { label: timer.title, enabled: false },
          {
            id: "pause",
            label: "Pause Timer",
            click: () => window?.webContents.send(Channels.pause, timer.taskId),
          },
        ]),
    { type: "separator" },
    { id: "open", label: "Open Linday", click: showWindow },
    { type: "separator" },
    { label: "Quit Linday", role: "quit" },
  ]);
  tray?.setContextMenu(trayMenu);
};

const decodeReport = Schema.decodeUnknownOption(RunningReport);
const decodeContinueReport = Schema.decodeUnknownOption(ContinueReport);

const isAppWindowSender = (event: { readonly sender: unknown; readonly senderFrame: { readonly url: string } | null }): boolean =>
  window !== null &&
  event.sender === window.webContents &&
  event.senderFrame === window.webContents.mainFrame &&
  isAllowedAppUrl(START_URL, event.senderFrame.url);

const createTray = () => {
  const icon = nativeImage.createFromPath(path.join(RESOURCES_DIR, "trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip("Linday");
  buildTrayMenu();

  ipcMain.on(Channels.running, (event, payload: unknown) => {
    if (!isAppWindowSender(event)) return;
    const report = decodeReport(payload);
    if (Option.isNone(report)) return;
    running = report.value;
    buildTrayMenu();
    Effect.runSync(renderTray);
  });
  ipcMain.on(Channels.continueOffer, (event, payload: unknown) => {
    if (!isAppWindowSender(event)) return;
    const report = decodeContinueReport(payload);
    if (Option.isNone(report)) return;
    offer = report.value;
    buildTrayMenu();
  });

  // The window reports changes only; the elapsed time ticks here, so it stays
  // current while the window is hidden and its timers are throttled.
  Effect.runFork(Effect.repeat(renderTray, Schedule.spaced("1 second")));

  // Lets the Electron tests read the menu bar and click its menu; only in the test build.
  if (LINDAY_TEST_HOOKS) {
    Object.assign(globalThis, {
      lindayTray: { title: () => tray?.getTitle(), click: (id: string) => trayMenu?.getMenuItemById(id)?.click() },
    });
  }
};

const decodeText = Schema.decodeUnknownOption(Schema.String);

/**
 * Encrypts and decrypts secrets (the Linear and Everhour API keys) for the
 * window with `safeStorage`, whose key the macOS Keychain holds, so the database only
 * stores the encrypted text. Only the app window may ask.
 */
const handleSecrets = () => {
  const textOf = (event: IpcMainInvokeEvent, payload: unknown): string => {
    if (!isAppWindowSender(event)) throw new Error("Not the app window.");
    const text = decodeText(payload);
    if (Option.isNone(text) || text.value === "") throw new Error("Expected a non-empty string.");
    return text.value;
  };
  ipcMain.handle(Channels.encryptSecret, async (event, payload: unknown) => {
    const secret = textOf(event, payload);
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("Encryption is not available.");
    return (await safeStorage.encryptStringAsync(secret)).toString("base64");
  });
  // `shouldReEncrypt` is ignored: the Keychain key does not rotate on macOS.
  ipcMain.handle(Channels.decryptSecret, async (event, payload: unknown) => {
    const encrypted = Buffer.from(textOf(event, payload), "base64");
    return (await safeStorage.decryptStringAsync(encrypted)).result;
  });
};

const decodeBackupRequest = Schema.decodeUnknownOption(BackupRequest);
const decodeFolder = Schema.decodeUnknownOption(FolderRequest);

/**
 * Automatic backups (backups.ts): the window sends what to write, the main
 * process writes it into the data directory's `backups` folder, and reveals
 * that folder or the data directory in Finder. Only the app window may ask.
 */
const handleBackups = () => {
  const backupsDir = () => path.join(app.getPath("userData"), "backups");
  const fromWindow = (event: IpcMainInvokeEvent) => {
    if (!isAppWindowSender(event)) throw new Error("Not the app window.");
  };
  ipcMain.handle(Channels.writeBackup, (event, payload: unknown) => {
    fromWindow(event);
    const request = decodeBackupRequest(payload);
    if (Option.isNone(request)) throw new Error("Not a backup request.");
    return writeBackup(backupsDir(), request.value);
  });
  ipcMain.handle(Channels.backupStatus, (event) => {
    fromWindow(event);
    return backupStatus(backupsDir());
  });
  ipcMain.handle(Channels.showFolder, async (event, payload: unknown) => {
    fromWindow(event);
    const folder = decodeFolder(payload);
    if (Option.isNone(folder)) throw new Error("Not a folder the app shows.");
    const dir = folder.value === "data" ? app.getPath("userData") : backupsDir();
    mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error !== "") throw new Error(error);
  });
};

const decodeRestart = Schema.decodeUnknownOption(RestartRequest);

/**
 * The app's own updates (updater.ts), in a signed release only
 * (`updatePolicy`). The window hears when one is downloaded and may ask to
 * restart for it; otherwise it is installed at the next quit.
 */
const handleUpdates = () => {
  let updater: Updater | null = null;
  const fromWindow = (event: IpcMainInvokeEvent) => {
    if (!isAppWindowSender(event)) throw new Error("Not the app window.");
  };
  ipcMain.handle(Channels.updateStatus, (event) => {
    fromWindow(event);
    const version = updater === null ? null : readyVersion(updater.state());
    return version === null ? null : { version };
  });
  ipcMain.handle(Channels.restartToUpdate, (event, payload: unknown) => {
    fromWindow(event);
    if (Option.isNone(decodeRestart(payload))) throw new Error("Restart takes no payload.");
    updater?.restart();
  });
  void readBuild(app.isPackaged).then((build) => {
    if (updatePolicy(build)._tag === "Off") return;
    updater = startUpdater({
      onReady: (version) => window?.webContents.send(Channels.updateReady, { version }),
      beforeQuit: () => {
        quitting = true;
      },
    });
  });
};

if (!app.requestSingleInstanceLock()) {
  // OPFS allows one open database: a second launch shows the running app.
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("activate", showWindow);

  void app.whenReady().then(() => {
    denyPermissions();
    if (DEV_URL === undefined) protocol.handle(APP_SCHEME, serveRenderer);
    handleSecrets();
    handleBackups();
    handleUpdates();
    window = createWindow();
    createTray();
  });
}
