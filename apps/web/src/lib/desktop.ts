import type { RunningTimer } from "@/data/Reads";

/** The running timer as the menu bar shows it. */
export interface MenuBarTimer extends RunningTimer {
  /** The key of the ticket the task mirrors (`ENG-58`), shown instead of the title. */
  readonly ticketKey: string | null;
}

/**
 * What the desktop app (apps/desktop, preload.ts) adds to the window. In a
 * browser it is missing and the web app runs on its own.
 */
export interface DesktopBridge {
  /** Shows the running timer in the menu bar, or clears it with `null`. */
  setRunningTimer(timer: MenuBarTimer | null): void;
  /** Called when the menu bar asks to pause the timer of a task; returns an unsubscribe. */
  onPauseRequested(listener: (taskId: string) => void): () => void;
  /** Encrypts a secret with a key held in the macOS Keychain (Electron `safeStorage`); returns base64. */
  encryptSecret(secret: string): Promise<string>;
  /** Decrypts what `encryptSecret` returned. */
  decryptSecret(encrypted: string): Promise<string>;
}

declare global {
  interface Window {
    readonly lindayDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window === "undefined" ? undefined : window.lindayDesktop;
