import * as Command from "@effect/ui/Command";
import * as Schema from "effect/Schema";
import { AutomaticBackups, BackupFailed, BackupStatus } from "@/data/backups";

/** The automatic backups there are, or `null` in the browser build, which writes none. */
export class ReadBackupStatus extends Command.Service<ReadBackupStatus>()("backups/ReadBackupStatus", {
  success: Schema.NullOr(BackupStatus),
  error: BackupFailed,
}) {
  static readonly layer = this.toLayer(AutomaticBackups.useSync((backups) => () => backups.status));
}

/** Reveals the desktop app's backups folder in Finder. */
export class ShowBackupsFolder extends Command.Service<ShowBackupsFolder>()("backups/ShowBackupsFolder", {
  error: BackupFailed,
}) {
  static readonly layer = this.toLayer(AutomaticBackups.useSync((backups) => () => backups.showFolder("backups")));
}

