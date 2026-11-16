import { useAtomValue } from "@effect/atom-react";
import { everhourBackgroundAtom, everhourWakeAtom } from "@/atoms/everhour";

/**
 * Keeps Everhour in step while the desktop app runs: starts the background
 * sync, and wakes it whenever tracked time or a timer changes. Renders nothing.
 */
export function EverhourAutoSync() {
  useAtomValue(everhourBackgroundAtom);
  useAtomValue(everhourWakeAtom);
  return null;
}
