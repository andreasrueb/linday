import {
  type Change,
  Command,
  CommandRejected,
  decide,
  eventsOf,
  type Origin,
  userOrigin,
} from "@linday/shared";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import { makeApply, tablesTouched } from "./apply";
import { makeContextLoader } from "./context";
import { IntegrationHooks } from "./integrations";
import { StorageGuard } from "./StorageGuard";

/**
 * The only write path for tasks, day rows, time entries, transitions and
 * labels. One command runs in one transaction (a savepoint when the caller
 * already has one): load the rows it needs, `decide` what to write, write it,
 * let the integration hooks see the events, and refresh the queries reading
 * the touched tables once the transaction commits.
 */
export class Commands extends Context.Service<
  Commands,
  {
    /** The writes the command made, in order; empty when it changed nothing. */
    execute(command: Command, origin?: Origin): Effect.Effect<ReadonlyArray<Change>, CommandRejected>;
    /** Several commands as one: if one is refused, none of them is written. */
    executeAll(
      commands: ReadonlyArray<Command>,
      origin?: Origin,
    ): Effect.Effect<ReadonlyArray<Change>, CommandRejected>;
  }
>()("linday/data/Commands") {
  static readonly layer = Layer.effect(
    Commands,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const hooks = yield* IntegrationHooks;
      const { replaced } = yield* StorageGuard;
      const reactivity = yield* Reactivity.Reactivity;
      const zone = yield* DateTime.CurrentTimeZone;
      const loadContext = makeContextLoader(sql);
      const apply = makeApply(sql);
      const decodeCommand = Schema.decodeUnknownEffect(Command);

      const execute = Effect.fn("Commands.execute")(
        function* (input: Command, origin: Origin = userOrigin) {
          // Checked under the connection permit, after any import or reset that got it first.
          if (yield* Ref.get(replaced)) {
            return yield* new CommandRejected({ reason: { _tag: "StorageReplaced" } });
          }
          const command = yield* decodeCommand(input).pipe(
            Effect.mapError((error) => new CommandRejected({ reason: { _tag: "InvalidInput", message: error.message } })),
          );
          const nowMs = yield* Clock.currentTimeMillis;
          const loaded = yield* loadContext(command, nowMs, zone);
          const ownership = yield* hooks.ownership({
            taskIds: [...loaded.tasks.keys()],
            entryIds: [
              ...new Set([
                ...loaded.entries.keys(),
                ...[...loaded.tasks.values()].flatMap((snapshot) => snapshot.entries.map((entry) => entry.id)),
              ]),
            ],
          });
          const changes = yield* Effect.fromResult(
            decide(command, { ...loaded, ownership }, { nowMs, zone, origin, idPrefix: yield* random.uuidV4() }),
          );
          for (const change of changes) yield* apply(change);
          yield* hooks.onChange(eventsOf(changes), origin);
          if (changes.length > 0) {
            // Inside the transaction this Reactivity defers until after commit.
            yield* (yield* Reactivity.Reactivity).invalidate(tablesTouched(changes));
          }
          return changes;
        },
        // Inside the transaction Reactivity is wrapped so that invalidations wait
        // for the commit (or for the caller's commit when nested).
        (effect) =>
          sql.withTransaction(effect).pipe(
            Effect.catchTag("SqlError", Effect.die),
            Effect.provideService(Reactivity.Reactivity, reactivity),
          ),
      );

      const executeAll = Effect.fn("Commands.executeAll")(
        function* (commands: ReadonlyArray<Command>, origin: Origin = userOrigin) {
          const changes: Change[] = [];
          for (const command of commands) changes.push(...(yield* execute(command, origin)));
          return changes;
        },
        (effect) =>
          sql.withTransaction(effect).pipe(
            Effect.catchTag("SqlError", Effect.die),
            Effect.provideService(Reactivity.Reactivity, reactivity),
          ),
      );

      return Commands.of({ execute, executeAll });
    }),
  );
}
