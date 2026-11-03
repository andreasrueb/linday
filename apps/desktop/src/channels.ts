/** IPC channels between the app window and the main process. */
export const Channels = {
  /** Window to main: the running timer changed (`RunningReport`). */
  running: "linday:running-timer",
  /** Main to window: pause the timer of this task id. */
  pause: "linday:pause-timer",
} as const;
