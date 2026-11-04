import * as Layer from "effect/Layer";
import { LinearApi } from "@/integrations/linear/LinearApi";
import { linearDescriptor, LinearSync } from "@/integrations/linear/LinearSync";
import { Admin } from "./Admin";
import { Commands } from "./Commands";
import { IntegrationHooks, Integrations } from "./integrations";
import { Reads } from "./Reads";
import { StorageGuard } from "./StorageGuard";

/** The integrations this build ships; ownership of linked tasks follows their descriptors. */
export const installedIntegrations = Integrations.layer([linearDescriptor]);

/**
 * Every data service with the installed integrations; needs a migrated
 * `SqlClient`, `SecureRandom`, a time zone, `Reactivity`, `LinearApi` and `SecretVault`.
 */
export const Services = LinearSync.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Commands.layer, Reads.layer, Admin.layer)),
  Layer.provideMerge(
    Layer.mergeAll(IntegrationHooks.fromLinks.pipe(Layer.provideMerge(installedIntegrations)), StorageGuard.layer),
  ),
);

export { Admin, Commands, LinearApi, LinearSync, Reads };
