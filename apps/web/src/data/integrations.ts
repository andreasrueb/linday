import type { DomainEvent, Origin, OwnedField, Owner, Ownership, OwnershipMode } from "@linday/shared";
import { nothingOwned } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { findAll } from "./rows";
import type { TableName } from "./schema";

/*
 * Where integrations plug in: the core knows them only through their
 * descriptors (`integrations/installed.ts`) and these hooks. The hooks run
 * inside the command's or import's transaction, so whatever they write
 * commits or rolls back with it; they must not do network I/O.
 */

/** The ids a command touches, for looking up who owns what. */
export interface OwnershipScope {
  readonly taskIds: ReadonlyArray<string>;
  readonly entryIds: ReadonlyArray<string>;
  /** The command may create a task, so who owns new tasks matters. */
  readonly createsTasks: boolean;
}

/** What an integration declares about itself. */
export interface IntegrationDescriptor {
  readonly id: string;
  readonly displayName: string;
  /** Task fields it owns for linked tasks, with the mode of each. */
  readonly ownedTaskFields: Partial<Record<OwnedField, OwnershipMode>>;
  /** Whether it owns the time entries it pulls. */
  readonly ownsPulledTime: boolean;
  /** Whether, while connected, its items are the tasks: the user creates none (`Ownership.newTasks`). */
  readonly ownsNewTasks?: boolean;
  /**
   * Sees every command's events inside its transaction, to note what to send
   * later. Must not do network I/O; a failure rolls the command back.
   */
  readonly onChange?: (events: ReadonlyArray<DomainEvent>, origin: Origin) => Effect.Effect<void, never, SqlClient.SqlClient>;
  /**
   * Its own tables, children first: emptied by a reset, never in a backup.
   * The shared ones (`integration_connections`, `integration_secrets`,
   * `integration_task_links`, `time_off`) are the core's.
   */
  readonly tables?: ReadonlyArray<TableName>;
  /**
   * Runs after an import replaced the tasks and the time, inside its
   * transaction: what it keeps about the replaced ones is redone from the
   * imported data. Must not do network I/O.
   */
  readonly onImport?: Effect.Effect<void, never, SqlClient.SqlClient>;
}

/**
 * The installed integrations, as an explicit list: one Effect service per
 * provider under a shared tag would replace each other instead of adding up.
 */
export class Integrations extends Context.Service<Integrations, ReadonlyArray<IntegrationDescriptor>>()(
  "linday/data/Integrations",
) {
  static readonly none = Layer.succeed(Integrations, []);
  static readonly layer = (descriptors: ReadonlyArray<IntegrationDescriptor>) => Layer.succeed(Integrations, descriptors);
}

const LinkedRow = Schema.Struct({ integrationId: Schema.String, taskId: Schema.String });
const PulledRow = Schema.Struct({ id: Schema.String });
const ConnectedRow = Schema.Struct({ integrationId: Schema.String });

export class IntegrationHooks extends Context.Service<
  IntegrationHooks,
  {
    /** The owned targets among `scope`. */
    ownership(scope: OwnershipScope): Effect.Effect<Ownership>;
    /** Called with a command's events after its writes; a failure rolls the command back. */
    onChange(events: ReadonlyArray<DomainEvent>, origin: Origin): Effect.Effect<void>;
  }
>()("linday/data/IntegrationHooks") {
  /** No integration: nothing is owned, changes are not recorded anywhere. */
  static readonly none = Layer.succeed(
    IntegrationHooks,
    IntegrationHooks.of({
      ownership: Effect.fn("IntegrationHooks.ownership")(function* (_scope: OwnershipScope) {
        return nothingOwned;
      }),
      onChange: Effect.fn("IntegrationHooks.onChange")(function* (_events: ReadonlyArray<DomainEvent>, _origin: Origin) {}),
    }),
  );

  /**
   * Ownership from `integration_task_links`: a linked task's fields belong to
   * the integration that linked it, as its descriptor declares. Detached links
   * own nothing. An integration that owns the time it pulls (`ownsPulledTime`)
   * owns its entries, `<integration id>:...` from an integration, locked: only
   * it may edit or delete one. New tasks belong to the first connected
   * integration (a row in `integration_connections`) that declares
   * `ownsNewTasks`. Changes go to every descriptor's `onChange`, in order.
   */
  static readonly fromLinks = Layer.effect(
    IntegrationHooks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const installed = yield* Integrations;
      const descriptors = new Map(installed.map((descriptor) => [descriptor.id, descriptor]));
      const linkedTasks = findAll({
        Request: Schema.Array(Schema.String),
        Result: LinkedRow,
        execute: (taskIds) => sql`
          SELECT integration_id, task_id FROM integration_task_links
          WHERE state = 'linked' AND task_id IN ${sql.in(taskIds)}`,
      });
      const pulledEntries = findAll({
        Request: Schema.Array(Schema.String),
        Result: PulledRow,
        execute: (entryIds) => sql`
          SELECT id FROM time_entries WHERE source = 'integration' AND id IN ${sql.in(entryIds)}`,
      });
      const timeOwners = installed.filter((descriptor) => descriptor.ownsPulledTime);
      const creators = installed.filter((descriptor) => descriptor.ownsNewTasks === true).map((descriptor) => descriptor.id);
      const connected = findAll({
        Request: Schema.Array(Schema.String),
        Result: ConnectedRow,
        execute: (ids) => sql`SELECT integration_id FROM integration_connections WHERE integration_id IN ${sql.in(ids)}`,
      });

      return IntegrationHooks.of({
        ownership: Effect.fn("IntegrationHooks.ownership")(function* (scope: OwnershipScope) {
          const entries = new Map<string, Owner>();
          if (timeOwners.length > 0 && scope.entryIds.length > 0) {
            for (const { id } of yield* pulledEntries(scope.entryIds)) {
              const owner = timeOwners.find((descriptor) => id.startsWith(`${descriptor.id}:`));
              if (owner !== undefined) entries.set(id, { integrationId: owner.id, mode: "locked" });
            }
          }
          const connectedIds =
            scope.createsTasks && creators.length > 0
              ? new Set((yield* connected(creators)).map((row) => row.integrationId))
              : new Set<string>();
          const newTasks = creators.find((id) => connectedIds.has(id));
          const owningNew = newTasks === undefined ? {} : { newTasks };
          if (scope.taskIds.length === 0) return { ...nothingOwned, entries, ...owningNew };
          const taskFields = new Map<string, Partial<Record<OwnedField, Owner>>>();
          for (const { integrationId, taskId } of yield* linkedTasks(scope.taskIds)) {
            const fields = descriptors.get(integrationId)?.ownedTaskFields ?? {};
            const owned: Partial<Record<OwnedField, Owner>> = { ...taskFields.get(taskId) };
            for (const [field, mode] of Object.entries(fields) as Array<[OwnedField, OwnershipMode]>) {
              owned[field] = { integrationId, mode };
            }
            taskFields.set(taskId, owned);
          }
          return { taskFields, entries, ...owningNew };
        }),
        onChange: Effect.fn("IntegrationHooks.onChange")(function* (events: ReadonlyArray<DomainEvent>, origin: Origin) {
          if (events.length === 0) return;
          for (const descriptor of installed) {
            if (descriptor.onChange !== undefined) {
              yield* descriptor.onChange(events, origin).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            }
          }
        }),
      });
    }),
  );
}

/**
 * Lets the time integration ask the ticket integration for issues by key:
 * Everhour has time on `WEB-2`, Linear takes the issue in as a booked task, so
 * the time lands on a task with the issue's title and link. Optional: without
 * it (or without Linear connected) the time is booked under Everhour's name.
 */
export class IssueFollower extends Context.Service<
  IssueFollower,
  {
    /** Takes in the issues with these keys that are not linked yet; never fails. */
    follow(identifiers: ReadonlyArray<string>): Effect.Effect<void>;
  }
>()("linday/data/IssueFollower") {}
