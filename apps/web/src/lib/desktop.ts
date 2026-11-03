import type { RunningTimer } from "@/data/Reads";

/**
 * What the desktop app (apps/desktop, preload.ts) adds to the window. In a
 * browser it is missing and the web app runs on its own.
 */
export interface DesktopBridge {
  /** Shows the running timer in the menu bar, or clears it with `null`. */
  setRunningTimer(timer: RunningTimer | null): void;
  /** Called when the menu bar asks to pause the timer of a task; returns an unsubscribe. */
  onPauseRequested(listener: (taskId: string) => void): () => void;
}

declare global {
  interface Window {
    readonly lindayDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window === "undefined" ? undefined : window.lindayDesktop;
