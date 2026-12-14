import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SecretUnavailable } from "@/data/secrets";
import { EverhourSync } from "@/data/services";
import { EverhourError } from "@/integrations/everhour/EverhourApi";
import {
  EverhourAttention,
  EverhourConnection,
  EverhourDesktopOnly,
  EverhourImport,
  EverhourImportRefused,
  EverhourImports,
  EverhourOtherAccount,
  EverhourTaskLink,
  EverhourTimerNotStopped,
  ImportPreview,
  ImportStarted,
} from "@/integrations/everhour/model";
import { EverhourTaskRef } from "@/integrations/everhour/plan";
import { EverhourStatus } from "@/integrations/everhour/status";
import { liveRead } from "./live";

/** Why Everhour could not be reached with the key: an Everhour error, or the Keychain refused the key. */
const EverhourFailure = Schema.Union([EverhourError, SecretUnavailable]);

/** The Everhour connection (never the key), or `None` when not connected. */
export class GetEverhourConnection extends Query.StreamService<GetEverhourConnection>()("data/GetEverhourConnection", {
  success: Schema.Option(EverhourConnection),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      return yield* liveRead(["integration_connections"], () => everhour.connection);
    }),
  );
}

/** Days to review and tasks without an Everhour task. */
export class GetEverhourAttention extends Query.StreamService<GetEverhourAttention>()("data/GetEverhourAttention", {
  success: EverhourAttention,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      return yield* liveRead(
        [
          "everhour_bookings",
          "everhour_task_links",
          "everhour_records",
          "everhour_days",
          "everhour_booking_shares",
          "everhour_timer_runs",
          "time_entries",
          "tasks",
        ],
        () => everhour.attention,
      );
    }),
  );
}

/** Everhour's timer, what waits to be sent and the week's totals, for the status area. */
export class GetEverhourStatus extends Query.StreamService<GetEverhourStatus>()("data/GetEverhourStatus", {
  success: EverhourStatus,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      return yield* liveRead(
        [
          "integration_connections",
          "everhour_bookings",
          "everhour_timer_runs",
          "everhour_records",
          "everhour_task_links",
          "time_entries",
          "tasks",
        ],
        () => everhour.status,
      );
    }),
  );
}

/** Where a task's time goes in Everhour, if decided. */
export class GetEverhourLink extends Query.StreamService<GetEverhourLink>()("data/GetEverhourLink", {
  args: { taskId: Schema.String },
  success: Schema.Option(EverhourTaskLink),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      return yield* liveRead(["everhour_task_links"], ({ taskId }: { readonly taskId: string }) => everhour.taskLink(taskId));
    }),
  );
}

/**
 * Checks the key with Everhour and stores it in the Keychain. A key of another
 * account than the one whose data Linday holds fails with `EverhourOtherAccount`
 * unless `startClean`, which forgets that data first.
 */
export class ConnectEverhour extends Command.Service<ConnectEverhour>()("data/ConnectEverhour", {
  args: { apiKey: Schema.Redacted(Schema.String), startClean: Schema.Boolean },
  success: Schema.Void,
  error: Schema.Union([EverhourError, SecretUnavailable, EverhourDesktopOnly, EverhourOtherAccount]),
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ apiKey, startClean }: { readonly apiKey: Redacted.Redacted<string>; readonly startClean: boolean }) =>
          everhour.connect(Redacted.value(apiKey), { startClean }),
    ),
  );
}

/** Stops Everhour's timer when linday runs it, then forgets the key; fails, changing nothing, when the timer cannot be stopped. */
export class DisconnectEverhour extends Command.Service<DisconnectEverhour>()("data/DisconnectEverhour", {
  error: EverhourTimerNotStopped,
}) {
  static readonly layer = this.toLayer(EverhourSync.useSync((everhour) => () => everhour.disconnect));
}

/** Disconnects although Everhour's timer could not be stopped: it runs on in Everhour. */
export class DisconnectEverhourAnyway extends Command.Service<DisconnectEverhourAnyway>()("data/DisconnectEverhourAnyway") {
  static readonly layer = this.toLayer(EverhourSync.useSync((everhour) => () => everhour.disconnectAnyway));
}

/** Reads Everhour's day totals and time off of older days, for the balance. */
export class ReadEverhourHistory extends Command.Service<ReadEverhourHistory>()("data/ReadEverhourHistory", {
  args: { from: Schema.String, to: Schema.String },
  success: Schema.Struct({ days: Schema.Int }),
  error: EverhourFailure,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ from, to }: { readonly from: string; readonly to: string }) =>
          everhour.readHistory(from, to),
    ),
  );
}

/** The user's "Sync now": everything, time off included. */
export class SyncEverhour extends Command.Service<SyncEverhour>()("data/SyncEverhour") {
  static readonly layer = this.toLayer(EverhourSync.useSync((everhour) => () => everhour.syncAll));
}

/** Everhour tasks matching `query`. */
export class SearchEverhourTasks extends Command.Service<SearchEverhourTasks>()("data/SearchEverhourTasks", {
  args: { query: Schema.String },
  success: Schema.Array(EverhourTaskRef),
  error: EverhourFailure,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ query }: { readonly query: string }) =>
          everhour.searchTasks(query),
    ),
  );
}

/** Books a task's time to an Everhour task from now on, or never with `null`. */
export class ChooseEverhourTask extends Command.Service<ChooseEverhourTask>()("data/ChooseEverhourTask", {
  args: { taskId: Schema.String, task: Schema.NullOr(EverhourTaskRef) },
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ taskId, task }: { readonly taskId: string; readonly task: EverhourTaskRef | null }) =>
          everhour.chooseTask(taskId, task),
    ),
  );
}

/** Forgets a task's choice; a task from Linear is matched by its key again. */
export class ClearEverhourTask extends Command.Service<ClearEverhourTask>()("data/ClearEverhourTask", {
  args: { taskId: Schema.String },
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ taskId }: { readonly taskId: string }) =>
          everhour.clearTask(taskId),
    ),
  );
}

/** For a refused day: leave Everhour as it is, or send the change again. */
export class ResolveEverhourDay extends Command.Service<ResolveEverhourDay>()("data/ResolveEverhourDay", {
  args: { taskId: Schema.String, day: Schema.String, how: Schema.Literals(["accept", "retry"]) },
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ taskId, day, how }: { readonly taskId: string; readonly day: string; readonly how: "accept" | "retry" }) =>
          everhour.resolve(taskId, day, how),
    ),
  );
}

/** Why a history import cannot go on: Everhour, the Keychain, or the import itself. */
const ImportFailure = Schema.Union([EverhourError, SecretUnavailable, EverhourImportRefused]);

/** The history imports and the last day an import may fill now. */
export class GetEverhourImports extends Query.StreamService<GetEverhourImports>()("data/GetEverhourImports", {
  success: EverhourImports,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const everhour = yield* EverhourSync;
      // The last day moves with linday's earliest time.
      return yield* liveRead(["everhour_imports", "everhour_import_made", "time_entries"], () => everhour.imports);
    }),
  );
}

/** What importing the days from `from` would write; writes nothing. */
export class PreviewEverhourImport extends Command.Service<PreviewEverhourImport>()("data/PreviewEverhourImport", {
  args: { from: Schema.String },
  success: ImportPreview,
  error: ImportFailure,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ from }: { readonly from: string }) =>
          everhour.previewImport(from),
    ),
  );
}

/** Starts a history import of the days from `from`. */
export class BeginEverhourImport extends Command.Service<BeginEverhourImport>()("data/BeginEverhourImport", {
  args: { from: Schema.String },
  success: ImportStarted,
  error: ImportFailure,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ from }: { readonly from: string }) =>
          everhour.beginImport(from),
    ),
  );
}

/** Writes the next month of an import, whole or not at all; runs to its end when the dialog closes. */
export class ImportEverhourMonth extends Command.Service<ImportEverhourMonth>()("data/ImportEverhourMonth", {
  args: { importId: Schema.String },
  success: EverhourImport,
  error: ImportFailure,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ importId }: { readonly importId: string }) =>
          everhour.importMonth(importId),
    ),
  );
}

/** Stops an import after the month it is on. */
export class CancelEverhourImport extends Command.Service<CancelEverhourImport>()("data/CancelEverhourImport", {
  args: { importId: Schema.String },
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ importId }: { readonly importId: string }) =>
          everhour.cancelImport(importId),
    ),
  );
}

/** Takes an import back as one. */
export class UndoEverhourImport extends Command.Service<UndoEverhourImport>()("data/UndoEverhourImport", {
  args: { importId: Schema.String },
  error: EverhourImportRefused,
}) {
  static readonly layer = this.toLayer(
    EverhourSync.useSync(
      (everhour) =>
        ({ importId }: { readonly importId: string }) =>
          everhour.undoImport(importId),
    ),
  );
}
