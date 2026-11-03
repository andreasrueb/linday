import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { Channels } from "./channels";

/**
 * The bridge the web app sees as `window.lindayDesktop` (typed in
 * apps/web/src/lib/desktop.ts). The renderer stays sandboxed: it reports the
 * running timer and hears requests to pause it, nothing else.
 */
contextBridge.exposeInMainWorld("lindayDesktop", {
  setRunningTimer: (timer: unknown) => ipcRenderer.send(Channels.running, timer),
  onPauseRequested: (listener: (taskId: string) => void) => {
    const handler = (_event: IpcRendererEvent, taskId: string) => listener(taskId);
    ipcRenderer.on(Channels.pause, handler);
    return () => {
      ipcRenderer.off(Channels.pause, handler);
    };
  },
});
