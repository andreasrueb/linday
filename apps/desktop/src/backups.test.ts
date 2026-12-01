import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { BackupRequest, backupStatus, FolderRequest, KEEP, toPrune, writeBackup } from "./backups";

const freshDir = () => path.join(mkdtempSync(path.join(tmpdir(), "linday-backups-")), "backups");

/** An SQLite file's first 100 bytes: the header, then zeros. */
const sqliteBytes = () => {
  const bytes = new Uint8Array(100);
  bytes.set(Array.from("SQLite format 3\u0000", (c) => c.charCodeAt(0)));
  return bytes;
};

const throws = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch {
    return true;
  }
};

const daily = (day: string, json = `{"day":"${day}"}`): BackupRequest => ({ _tag: "Daily", day, json });

test("a daily backup is written once a day; a second run the same day keeps the first file", () => {
  const dir = freshDir();
  const first = writeBackup(dir, daily("2026-12-01", '{"first":true}'));
  const second = writeBackup(dir, daily("2026-12-01", '{"second":true}'));
  expect([first, second, readFileSync(path.join(dir, "linday-2026-12-01.json"), "utf8")]).toEqual([
    { written: true },
    { written: false },
    '{"first":true}',
  ]);
  expect(readdirSync(dir)).toEqual(["linday-2026-12-01.json"]);
});

test("the 15th daily backup deletes the oldest, and other files in the folder stay", () => {
  const dir = freshDir();
  writeBackup(dir, daily("2026-11-01"));
  writeFileSync(path.join(dir, "notes.txt"), "mine");
  for (let day = 2; day <= 15; day++) writeBackup(dir, daily(`2026-11-${String(day).padStart(2, "0")}`));
  const names = readdirSync(dir).sort();
  expect(names.length).toBe(KEEP + 1);
  expect([names[0], names.at(-2), names.at(-1)]).toEqual(["linday-2026-11-02.json", "linday-2026-11-15.json", "notes.txt"]);
});

test("a backup for an earlier day (the clock set back) is written beside the later ones", () => {
  const dir = freshDir();
  writeBackup(dir, daily("2026-12-01"));
  expect(writeBackup(dir, daily("2026-11-30"))).toEqual({ written: true });
  expect(backupStatus(dir).days).toEqual(["2026-12-01", "2026-11-30"]);
});

test("retention counts each kind on its own, newest names first", () => {
  const dailies = Array.from({ length: 16 }, (_, i) => `linday-2026-11-${String(i + 1).padStart(2, "0")}.json`);
  const upgrades = ["linday-before-upgrade-2026-11-01-from-0010.sqlite"];
  expect(toPrune([...upgrades, ...dailies, "linday-2026-11-01.json.tmp"])).toEqual([
    "linday-2026-11-02.json",
    "linday-2026-11-01.json",
  ]);
});

test("a failed write leaves no file, not even a half one, and the old backups stay", () => {
  const dir = freshDir();
  writeBackup(dir, daily("2026-11-30"));
  // The write itself fails: the folder is read-only.
  chmodSync(dir, 0o500);
  try {
    expect(throws(() => writeBackup(dir, daily("2026-12-01")))).toBe(true);
  } finally {
    chmodSync(dir, 0o700);
  }
  // The rename fails, after the whole file was written under its temporary name.
  const taken = "linday-before-upgrade-2026-12-01-from-0010.sqlite";
  mkdirSync(path.join(dir, taken, "in-the-way"), { recursive: true });
  expect(
    throws(() => writeBackup(dir, { _tag: "BeforeUpgrade", day: "2026-12-01", fromMigration: 10, bytes: sqliteBytes() })),
  ).toBe(true);
  expect(readdirSync(dir).sort()).toEqual(["linday-2026-11-30.json", taken]);
});

test("a database copy before an update is named by its day and the migration it had", () => {
  const dir = freshDir();
  writeBackup(dir, { _tag: "BeforeUpgrade", day: "2026-12-01", fromMigration: 10, bytes: sqliteBytes() });
  expect(readdirSync(dir)).toEqual(["linday-before-upgrade-2026-12-01-from-0010.sqlite"]);
  expect(backupStatus(dir)).toEqual({ days: [], lastWrittenAtMs: null });
});

test("the status names the days with a daily backup and when the newest was written", () => {
  const dir = freshDir();
  expect(backupStatus(dir)).toEqual({ days: [], lastWrittenAtMs: null });
  writeBackup(dir, daily("2026-11-30"));
  writeBackup(dir, daily("2026-12-01"));
  const status = backupStatus(dir);
  expect(status.days).toEqual(["2026-12-01", "2026-11-30"]);
  expect(typeof status.lastWrittenAtMs).toBe("number");
});

test("requests the window may not make are refused", () => {
  const decode = Schema.decodeUnknownOption(BackupRequest);
  const notSqlite = new Uint8Array(100);
  expect(
    [
      { _tag: "Daily", day: "../../evil", json: "{}" },
      { _tag: "Daily", day: "2026-12-01", json: "" },
      { _tag: "Daily", day: "2026-12-01" },
      { _tag: "BeforeUpgrade", day: "2026-12-01", fromMigration: 10, bytes: notSqlite },
      { _tag: "BeforeUpgrade", day: "2026-12-01", fromMigration: 0, bytes: sqliteBytes() },
      { _tag: "BeforeUpgrade", day: "2026-12-01", fromMigration: 10, bytes: "SQLite format 3" },
      { _tag: "Delete", day: "2026-12-01" },
      "linday-2026-12-01.json",
    ].map((payload) => Option.isSome(decode(payload))),
  ).toEqual([false, false, false, false, false, false, false, false]);
  expect(Option.isSome(decode(daily("2026-12-01")))).toBe(true);
  expect(
    ["data", "backups", "/etc", "../data"].map((payload) => Option.isSome(Schema.decodeUnknownOption(FolderRequest)(payload))),
  ).toEqual([true, true, false, false]);
});
