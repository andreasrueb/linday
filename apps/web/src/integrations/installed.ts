import type { IntegrationDescriptor } from "@/data/integrations";
import { everhourDescriptor } from "./everhour/descriptor";
import { linearDescriptor } from "./linear/descriptor";

/**
 * The integrations this build installs, in the order their hooks run: the
 * one place the core learns which there are. Pure data, so screens may read
 * names from it too.
 */
export const INSTALLED: ReadonlyArray<IntegrationDescriptor> = [linearDescriptor, everhourDescriptor];
