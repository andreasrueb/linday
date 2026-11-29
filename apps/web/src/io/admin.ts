import * as Command from "@effect/ui/Command";
import * as Query from "@effect/ui/Query";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import { ImportResult, Snapshot } from "@/data/Admin";
import { SnapshotInvalid } from "@/data/errors";
import { TABLES, type TableName } from "@/data/schema";
import { Admin } from "@/data/services";

/** The rows of one table, for the data explorer; read again whenever it is written. */
export class GetTableRows extends Query.StreamService<GetTableRows>()("data/GetTableRows", {
  args: { table: Schema.Literals(TABLES) },
  success: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const admin = yield* Admin;
      const reactivity = yield* Reactivity.Reactivity;
      // `liveRead` with the one table the args name.
      return ({ table }: { readonly table: TableName }) => reactivity.stream([table], admin.listTable(table));
    }),
  );
}

/**
 * Replaces all data with a backup, or with `dryRun` only reports what would
 * change. A real import stops all commands until the app reloads.
 */
export class ImportSnapshot extends Command.Service<ImportSnapshot>()("data/ImportSnapshot", {
  args: { snapshot: Snapshot, dryRun: Schema.Boolean },
  success: ImportResult,
  error: SnapshotInvalid,
}) {
  static readonly layer = this.toLayer(
    Admin.useSync(
      (admin) =>
        ({ snapshot, dryRun }: { readonly snapshot: Snapshot; readonly dryRun: boolean }) =>
          admin.importSnapshot(snapshot, { dryRun }),
    ),
  );
}

/** Deletes everything; stops all commands until the app reloads. */
export class ResetAllData extends Command.Service<ResetAllData>()("data/ResetAllData", { success: Schema.Void }) {
  static readonly layer = this.toLayer(Admin.useSync((admin) => () => admin.resetAllData));
}

/** Reads a table's rows again: the data explorer's Refresh. */
export class RefreshTableRows extends Command.Service<RefreshTableRows>()("data/RefreshTableRows", {
  args: { table: Schema.Literals(TABLES) },
}) {
  static readonly layer = this.toLayer(
    Reactivity.Reactivity.useSync(
      (reactivity) =>
        ({ table }: { readonly table: TableName }) =>
          reactivity.invalidate([table]),
    ),
  );
}
