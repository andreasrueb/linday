import { INSTALLED } from "@/integrations/installed";

/*
 * What the screens call an integration, from its descriptor: its name for a
 * source id, for an entry it pulled (`<integration id>:...`, the entries it
 * owns), and for the one that books time on work outside the list.
 */

/** The integration's name for a source id, e.g. "Everhour" for `everhour`; the id itself for one not installed. */
export const integrationName = (id: string): string => INSTALLED.find((descriptor) => descriptor.id === id)?.displayName ?? id;

/** The name of the integration whose time the entry is, or `null` for linday's own. */
export const pulledBy = (entryId: string): string | null =>
  INSTALLED.find((descriptor) => descriptor.ownsPulledTime && entryId.startsWith(`${descriptor.id}:`))?.displayName ?? null;

/** The name of the integration whose time a booked task holds: the one that owns the time it pulls. */
export const bookedBy: string | null = INSTALLED.find((descriptor) => descriptor.ownsPulledTime)?.displayName ?? null;
