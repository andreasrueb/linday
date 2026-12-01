import * as Cause from "effect/Cause";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { formatDate } from "./format";

/**
 * Why the data could not be opened, as far as the error tells:
 * - `elsewhere`: another tab, window or copy of the app holds the database
 * - `storage`: the storage itself could not be opened
 * - `newer`: a newer release wrote the data (`DatabaseNewer`)
 * - `migration`: updating the data for this release failed (and was undone)
 * - `backup`: the copy before that update could not be saved, so nothing was updated
 * - `corrupt`: the database file is damaged (also when found so while copying it before an update)
 * - `unknown`: anything else, such as the day change dying at launch
 */
export const OpenFailureKind = Schema.Literals([
  "elsewhere",
  "storage",
  "newer",
  "migration",
  "backup",
  "corrupt",
  "unknown",
]);
export type OpenFailureKind = typeof OpenFailureKind.Type;

/** SQLite's result codes for a damaged file and for a file that is no database. */
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

const tagOf = (error: unknown): unknown => (Predicate.hasProperty(error, "_tag") ? error._tag : undefined);

/** The SQLite result code under an `SqlError`, if it has one. */
const sqliteCodeOf = (error: unknown): number | undefined => {
  if (!Predicate.hasProperty(error, "reason") || !Predicate.hasProperty(error.reason, "cause")) return undefined;
  const cause = error.reason.cause;
  return Predicate.hasProperty(cause, "code") && Predicate.isNumber(cause.code) ? cause.code & 0xff : undefined;
};

export const openFailureOf = (cause: Cause.Cause<unknown>): OpenFailureKind => {
  const error = Cause.squash(cause);
  switch (tagOf(error)) {
    case "DatabaseUnavailable":
      // The OPFS access handles are held by another open database.
      return Predicate.hasProperty(error, "name") && error.name === "NoModificationAllowedError" ? "elsewhere" : "storage";
    case "DatabaseNewer":
      return "newer";
    case "MigrationError":
      return "migration";
    case "BackupFailed":
      return "backup";
    case "DatabaseFileUnreadable":
      return "corrupt";
    case "SqlError": {
      const code = sqliteCodeOf(error);
      return code === SQLITE_CORRUPT || code === SQLITE_NOTADB ? "corrupt" : "unknown";
    }
    default:
      return "unknown";
  }
};

/**
 * Why the data may not open, for the app that runs: the desktop app's data is
 * held by one window at a time, a browser's by one tab.
 */
export const openElsewhereText = (inDesktop: boolean): string =>
  inDesktop
    ? "Linday may already be open in another window or another copy of the app. Close it, then retry."
    : "Linday may already be open in another tab or window of this browser. Close it, then retry.";

/** What the load failure screen says for `kind`, and what the user can do. */
export const openFailureText = (kind: OpenFailureKind, inDesktop: boolean): string => {
  switch (kind) {
    case "elsewhere":
      return openElsewhereText(inDesktop);
    case "storage":
      return inDesktop
        ? "Linday could not open its storage. Quit Linday and open it again; if that does not help, restart the Mac."
        : "This browser could not open Linday's storage. Close Linday in other tabs, make sure this site may store data, then retry.";
    case "newer":
      return "This data was written by a newer version of Linday. Install that version or newer to open it. Nothing was changed.";
    case "migration":
      return inDesktop
        ? "Linday could not update your data for this version. Nothing was changed: a failed update is undone, and your backups are in the backups folder of the data folder. Install the version you used before, and report the problem."
        : "Linday could not update your data for this version. Nothing was changed: a failed update is undone. Report the problem.";
    case "backup":
      return "Before it updates your data for this version, Linday saves a copy of it. That failed, so nothing was updated. Make sure the disk has free space, then retry.";
    case "corrupt":
      return inDesktop
        ? "Your data file is damaged and cannot be read. Keep the data folder as it is and report the problem; your automatic backups are in its backups folder."
        : "Linday's data in this browser is damaged and cannot be read. Keep this site's data as it is and report the problem.";
    case "unknown":
      return inDesktop
        ? "Something went wrong while opening your data. Retry; if it keeps failing, quit Linday and open it again."
        : "Something went wrong while opening your data. Retry; if it keeps failing, close this tab and open Linday again.";
  }
};

/** The word the user types before the data is updated without the copy before it. */
export const WITHOUT_COPY_WORD = "update";

/**
 * Whether the screen offers to update without the copy before the update:
 * only when that copy could not be saved, never for data that is newer,
 * damaged, or failed to update.
 */
export const offersUpdateWithoutCopy = (kind: OpenFailureKind): boolean => kind === "backup";

/** What updating without the copy risks, with the newest daily backup when one is known. */
export const withoutCopyRiskText = (newestBackupDay: string | null): string =>
  newestBackupDay === null
    ? "Linday will update your data without saving a copy first. If the update fails, there is no copy from before it."
    : `Linday will update your data without saving a copy first. If the update fails, there is no copy from before it; your newest daily backup, from ${formatDate(newestBackupDay)}, is in the backups folder.`;
