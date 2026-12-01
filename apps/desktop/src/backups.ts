import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";

/*
 * Automatic backups in the `backups` folder of the app's data directory: one
 * JSON backup a day (the manual export's file), and a copy of the database
 * file before the app updates its schema. The window asks over IPC; only the
 * main process writes files.
 */

/** How many of each kind are kept; older ones are deleted after a write. */
export const KEEP = 14;

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

/** SQLite's file header: the first 16 bytes of every database file. */
const SQLITE_HEADER = "SQLite format 3\u0000";

const isSqliteFile = (bytes: Uint8Array): boolean =>
  bytes.length >= 100 && String.fromCharCode(...bytes.subarray(0, 16)) === SQLITE_HEADER;

/** What the window may ask to write: today's JSON backup, or the database file before an update. */
export const BackupRequest = Schema.Union([
  Schema.TaggedStruct("Daily", {
    /** The local day the backup is for, named by the window, which knows the app's day. */
    day: Day,
    json: Schema.String.check(Schema.isMinLength(2)),
  }),
  Schema.TaggedStruct("BeforeUpgrade", {
    day: Day,
    /** The last migration the database has, before the update. */
    fromMigration: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    bytes: Schema.Uint8Array.check(Schema.makeFilter((bytes) => isSqliteFile(bytes) || "not an SQLite database file")),
  }),
]);
export type BackupRequest = typeof BackupRequest.Type;

/** The automatic backups there are: the days with a daily backup, newest first, and when the newest was written. */
export const BackupStatus = Schema.Struct({
  days: Schema.Array(Schema.String),
  lastWrittenAtMs: Schema.NullOr(Schema.Number),
});
export type BackupStatus = typeof BackupStatus.Type;

const DAILY = /^linday-(\d{4}-\d{2}-\d{2})\.json$/;
const BEFORE_UPGRADE = /^linday-before-upgrade-\d{4}-\d{2}-\d{2}-from-\d{4}\.sqlite$/;

export const fileNameOf = (request: BackupRequest): string =>
  request._tag === "Daily"
    ? `linday-${request.day}.json`
    : `linday-before-upgrade-${request.day}-from-${String(request.fromMigration).padStart(4, "0")}.sqlite`;

/**
 * The files to delete after a write: of each kind, all but the `KEEP` with the
 * latest names (names sort by day). Other files in the folder are left alone.
 */
export const toPrune = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  [DAILY, BEFORE_UPGRADE].flatMap((kind) =>
    names
      .filter((name) => kind.test(name))
      .sort()
      .reverse()
      .slice(KEEP),
  );

/**
 * Writes `data` as `name` in `dir`: to a temporary name first, flushed, then
 * renamed, so a crash leaves the old file or the new one, never half a file.
 */
export const writeAtomically = (dir: string, name: string, data: string | Uint8Array): void => {
  mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${name}.${process.pid}.tmp`);
  try {
    const fd = openSync(temp, "w");
    try {
      writeSync(fd, typeof data === "string" ? Buffer.from(data, "utf8") : data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path.join(dir, name));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
};

const listNames = (dir: string): ReadonlyArray<string> => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * Writes a requested backup and deletes the old ones. A daily backup for a
 * day that has one already is not written again (the app asks after every
 * start and day change). Returns whether a file was written.
 */
export const writeBackup = (dir: string, request: BackupRequest): { readonly written: boolean } => {
  const name = fileNameOf(request);
  if (request._tag === "Daily" && listNames(dir).includes(name)) return { written: false };
  writeAtomically(dir, name, request._tag === "Daily" ? request.json : request.bytes);
  for (const old of toPrune(listNames(dir))) rmSync(path.join(dir, old), { force: true });
  return { written: true };
};

export const backupStatus = (dir: string): BackupStatus => {
  const days = listNames(dir)
    .flatMap((name) => DAILY.exec(name)?.[1] ?? [])
    .sort()
    .reverse();
  const newest = days[0];
  return {
    days,
    lastWrittenAtMs: newest === undefined ? null : statSync(path.join(dir, `linday-${newest}.json`)).mtimeMs,
  };
};

/** The folders the window may reveal in Finder: the data directory, or its backups. */
export const FolderRequest = Schema.Literals(["data", "backups"]);
