/** IPC channels between the app window and the main process. */
export const Channels = {
  /** Window to main: the running timer changed (`RunningReport`). */
  running: "linday:running-timer",
  /** Main to window: pause the timer of this task id. */
  pause: "linday:pause-timer",
  /** Window to main: the task to continue after a pause changed (`ContinueReport`). */
  continueOffer: "linday:continue-offer",
  /** Main to window: start the timer of this task id again. */
  resume: "linday:continue-task",
  /** Window to main, answered: encrypt a secret (string) with `safeStorage`, as base64. */
  encryptSecret: "linday:encrypt-secret",
  /** Window to main, answered: decrypt what `encryptSecret` returned. */
  decryptSecret: "linday:decrypt-secret",
} as const;
