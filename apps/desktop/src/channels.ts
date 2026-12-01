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
  /** Window to main, answered: write an automatic backup (`BackupRequest`) to the backups folder. */
  writeBackup: "linday:write-backup",
  /** Window to main, answered: the automatic backups there are (`BackupStatus`). */
  backupStatus: "linday:backup-status",
  /** Window to main, answered: reveal a folder in Finder (`FolderRequest`: "data" or "backups"). */
  showFolder: "linday:show-folder",
  /** Main to window: an update was downloaded (`UpdateReady`) and is installed at the next quit. */
  updateReady: "linday:update-ready",
  /** Window to main, answered: the downloaded update (`UpdateReady`), or `null`. */
  updateStatus: "linday:update-status",
  /** Window to main, answered: quit, install the downloaded update and start again (no payload). */
  restartToUpdate: "linday:restart-to-update",
} as const;
