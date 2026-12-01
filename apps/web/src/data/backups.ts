import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { DesktopBridge } from "@/lib/desktop";

/** The automatic backups there are: the days with a daily backup, newest first, and when the newest was written. */
export const BackupStatus = Schema.Struct({
  days: Schema.Array(Schema.String),
  lastWrittenAtMs: Schema.NullOr(Schema.Number),
});
export type BackupStatus = typeof BackupStatus.Type;

/** An automatic backup that could not be written or read, or a folder that could not be shown. */
export class BackupFailed extends Schema.TaggedError<BackupFailed>()("BackupFailed", { message: Schema.String }) {}

/**
 * Automatic backups, which the desktop app writes into its data directory.
 * The browser build has no file access: there `available` is false, nothing
 * is written and there is no status.
 */
export class AutomaticBackups extends Context.Service<
  AutomaticBackups,
  {
    readonly available: boolean;
    readonly status: Effect.Effect<BackupStatus | null, BackupFailed>;
    /** Writes the day's JSON backup unless it exists; whether it was written. */
    writeDaily(day: string, json: string): Effect.Effect<boolean, BackupFailed>;
    /** Saves the database file as it is before migrations run on it. */
    writeBeforeUpgrade(day: string, fromMigration: number, bytes: Uint8Array): Effect.Effect<void, BackupFailed>;
    showFolder(folder: "data" | "backups"): Effect.Effect<void, BackupFailed>;
  }
>()("linday/data/AutomaticBackups") {
  static readonly none = Layer.succeed(
    AutomaticBackups,
    AutomaticBackups.of({
      available: false,
      status: Effect.succeed(null),
      writeDaily: Effect.fn("AutomaticBackups.writeDaily")(function* () {
        return false;
      }),
      writeBeforeUpgrade: Effect.fn("AutomaticBackups.writeBeforeUpgrade")(function* () {}),
      showFolder: Effect.fn("AutomaticBackups.showFolder")(function* () {
        return yield* new BackupFailed({ message: "Only the desktop app has a data folder." });
      }),
    }),
  );

  /** The desktop app: the main process writes the files (apps/desktop/src/backups.ts). */
  static readonly desktop = (bridge: Pick<DesktopBridge, "writeBackup" | "backupStatus" | "showFolder">) => {
    const call = <A>(what: string, run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (cause) =>
          new BackupFailed({ message: `${what}: ${cause instanceof Error ? cause.message : String(cause)}` }),
      });
    return Layer.succeed(
      AutomaticBackups,
      AutomaticBackups.of({
        available: true,
        status: call("Could not read the backups folder", () => bridge.backupStatus()),
        writeDaily: Effect.fn("AutomaticBackups.writeDaily")(function* (day: string, json: string) {
          const { written } = yield* call("Could not write the backup", () => bridge.writeBackup({ _tag: "Daily", day, json }));
          return written;
        }),
        writeBeforeUpgrade: Effect.fn("AutomaticBackups.writeBeforeUpgrade")(function* (
          day: string,
          fromMigration: number,
          bytes: Uint8Array,
        ) {
          yield* call("Could not save a copy of the data before the update", () =>
            bridge.writeBackup({ _tag: "BeforeUpgrade", day, fromMigration, bytes }),
          );
        }),
        showFolder: Effect.fn("AutomaticBackups.showFolder")(function* (folder: "data" | "backups") {
          yield* call("Could not show the folder", () => bridge.showFolder(folder));
        }),
      }),
    );
  };
}
