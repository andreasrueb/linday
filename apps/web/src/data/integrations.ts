import type { DomainEvent, Origin, OwnedField, Ownership, OwnershipMode } from "@linday/shared";
import { nothingOwned } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/*
 * Where integrations (Linear for tickets, Everhour for time, ...) will plug
 * in. Nothing is built on them yet: the defaults own nothing and ignore every
 * change. Both hooks run inside the command's transaction, so whatever they
 * write commits or rolls back with it; they must not do network I/O.
 */

/** The ids a command touches, for looking up who owns what. */
export interface OwnershipScope {
  readonly taskIds: ReadonlyArray<string>;
  readonly entryIds: ReadonlyArray<string>;
}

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
}

/** What an integration declares about itself. */
export interface IntegrationDescriptor {
  readonly id: string;
  readonly displayName: string;
  /** Task fields it owns for linked tasks, with the mode of each. */
  readonly ownedTaskFields: Partial<Record<OwnedField, OwnershipMode>>;
  /** Whether it owns the time entries it pulls. */
  readonly ownsPulledTime: boolean;
}

/**
 * The installed integrations, as an explicit list: one Effect service per
 * provider under a shared tag would replace each other instead of adding up.
 */
export class Integrations extends Context.Service<Integrations, ReadonlyArray<IntegrationDescriptor>>()(
  "linday/data/Integrations",
) {
  static readonly none = Layer.succeed(Integrations, []);
}
