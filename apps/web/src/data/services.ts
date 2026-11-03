import * as Layer from "effect/Layer";
import { Admin } from "./Admin";
import { Commands } from "./Commands";
import { IntegrationHooks, Integrations } from "./integrations";
import { Reads } from "./Reads";
import { StorageGuard } from "./StorageGuard";

/**
 * Every data service, with no integrations installed; needs a migrated
 * `SqlClient`, `SecureRandom`, a time zone and `Reactivity`.
 */
export const Services = Layer.mergeAll(Commands.layer, Reads.layer, Admin.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(IntegrationHooks.none, Integrations.none, StorageGuard.layer)),
);

export { Admin, Commands, Reads };
