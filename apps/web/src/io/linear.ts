import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SecretUnavailable } from "@/data/secrets";
import { LinearSync } from "@/data/services";
import { LinearError } from "@/integrations/linear/LinearApi";
import { LinearConnection, LinearTeamStates, TaskLink } from "@/integrations/linear/LinearSync";
import { HandOffChoice, PointMinutes } from "@/integrations/linear/plan";
import { liveRead } from "./live";

/** Why Linear could not be reached with the key: a Linear error, or the Keychain refused the key. */
const LinearFailure = Schema.Union([LinearError, SecretUnavailable]);

/** The Linear connection (never the key), or `None` when not connected. */
export class GetLinearConnection extends Query.StreamService<GetLinearConnection>()("data/GetLinearConnection", {
  success: Schema.Option(LinearConnection),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const linear = yield* LinearSync;
      return yield* liveRead(["integration_connections"], () => linear.connection);
    }),
  );
}

/**
 * The teams the stored key can see, with their started states, asked of Linear once: again only when the
 * key changes (`ConnectLinear`, `DisconnectLinear`) or after a failed read
 * (`ReloadLinearTeams`), not with every write to the connection, which the
 * syncs make every minute.
 */
export class GetLinearTeams extends Query.Service<GetLinearTeams>()("data/GetLinearTeams", {
  success: Schema.Array(LinearTeamStates),
  error: LinearFailure,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(LinearSync.useSync((linear) => () => linear.teams));
}

/**
 * Asks Linear for the teams again. The cache never retries a failed read, and
 * the teams are read only once, so a read that failed (Linear down, offline)
 * stays failed until this runs: from "Retry", or "Sync now" while it shows.
 */
export class ReloadLinearTeams extends Command.Service<ReloadLinearTeams>()("data/ReloadLinearTeams", {
  invalidates: () => [GetLinearTeams],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** The Linear issue a task mirrors, if any. */
export class GetLinearLink extends Query.StreamService<GetLinearLink>()("data/GetLinearLink", {
  args: { taskId: Schema.String },
  success: Schema.Option(TaskLink),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const linear = yield* LinearSync;
      return yield* liveRead(["integration_task_links"], ({ taskId }: { readonly taskId: string }) => linear.link(taskId));
    }),
  );
}

/** Issue keys (`ENG-58`) of linked tasks, by task id, for lists. */
export class GetLinearKeys extends Query.StreamService<GetLinearKeys>()("data/GetLinearKeys", {
  success: Schema.ReadonlyMap(Schema.String, Schema.String),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const linear = yield* LinearSync;
      return yield* liveRead(["integration_task_links"], () => linear.linkedKeys);
    }),
  );
}

/** Checks the key with Linear, then stores it. */
export class ConnectLinear extends Command.Service<ConnectLinear>()("data/ConnectLinear", {
  args: { apiKey: Schema.Redacted(Schema.String) },
  success: Schema.Void,
  error: LinearFailure,
  invalidates: () => [GetLinearTeams],
}) {
  static readonly layer = this.toLayer(
    LinearSync.useSync(
      (linear) =>
        ({ apiKey }: { readonly apiKey: Redacted.Redacted<string> }) =>
          linear.connect(Redacted.value(apiKey)),
    ),
  );
}

/** The teams whose unassigned issues count as mine. */
export class SetLinearTeams extends Command.Service<SetLinearTeams>()("data/SetLinearTeams", {
  args: { teamIds: Schema.Array(Schema.String) },
}) {
  static readonly layer = this.toLayer(
    LinearSync.useSync(
      (linear) =>
        ({ teamIds }: { readonly teamIds: ReadonlyArray<string> }) =>
          linear.setUnassignedTeams(teamIds),
    ),
  );
}

/** Where work ends in a team: a choice, or `null` for automatic. */
export class SetLinearHandOff extends Command.Service<SetLinearHandOff>()("data/SetLinearHandOff", {
  args: { teamId: Schema.String, choice: Schema.NullOr(HandOffChoice) },
}) {
  static readonly layer = this.toLayer(
    LinearSync.useSync(
      (linear) =>
        ({ teamId, choice }: { readonly teamId: string; readonly choice: HandOffChoice | null }) =>
          linear.setHandOff(teamId, choice),
    ),
  );
}

/** What one point of an issue's estimate is worth in a team, in minutes; `null` for no rule. */
export class SetLinearPointMinutes extends Command.Service<SetLinearPointMinutes>()("data/SetLinearPointMinutes", {
  args: { teamId: Schema.String, minutes: Schema.NullOr(PointMinutes.value) },
}) {
  static readonly layer = this.toLayer(
    LinearSync.useSync(
      (linear) =>
        ({ teamId, minutes }: { readonly teamId: string; readonly minutes: number | null }) =>
          linear.setPointMinutes(teamId, minutes),
    ),
  );
}

/** Pulls issues now; problems are stored as the connection's last error. */
export class SyncLinear extends Command.Service<SyncLinear>()("data/SyncLinear") {
  static readonly layer = this.toLayer(LinearSync.useSync((linear) => () => linear.sync));
}

/** Forgets the key and the links; the tasks stay as local tasks. */
export class DisconnectLinear extends Command.Service<DisconnectLinear>()("data/DisconnectLinear", {
  invalidates: () => [GetLinearTeams],
}) {
  static readonly layer = this.toLayer(LinearSync.useSync((linear) => () => linear.disconnect));
}
