import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { Channels } from "./channels";

/**
 * The bridge the web app sees as `window.lindayDesktop` (typed in
 * apps/web/src/lib/desktop.ts). The renderer stays sandboxed: it reports the
 * running timer and the task to continue after a pause, hears requests to
 * pause the timer or start that task again, has secrets encrypted with
 * the macOS Keychain, has automatic backups written and a folder shown,
 * nothing else.
 */
contextBridge.exposeInMainWorld("lindayDesktop", {
  setRunningTimer: (timer: unknown) => ipcRenderer.send(Channels.running, timer),
  setContinueOffer: (offer: unknown) => ipcRenderer.send(Channels.continueOffer, offer),
  onContinueRequested: (listener: (taskId: string) => void) => {
    const handler = (_event: IpcRendererEvent, taskId: string) => listener(taskId);
    ipcRenderer.on(Channels.resume, handler);
    return () => {
      ipcRenderer.off(Channels.resume, handler);
    };
  },
  encryptSecret: (secret: unknown) => ipcRenderer.invoke(Channels.encryptSecret, secret),
  decryptSecret: (encrypted: unknown) => ipcRenderer.invoke(Channels.decryptSecret, encrypted),
  writeBackup: (request: unknown) => ipcRenderer.invoke(Channels.writeBackup, request),
  backupStatus: () => ipcRenderer.invoke(Channels.backupStatus),
  showFolder: (folder: unknown) => ipcRenderer.invoke(Channels.showFolder, folder),
  onPauseRequested: (listener: (taskId: string) => void) => {
    const handler = (_event: IpcRendererEvent, taskId: string) => listener(taskId);
    ipcRenderer.on(Channels.pause, handler);
    return () => {
      ipcRenderer.off(Channels.pause, handler);
    };
  },
});
