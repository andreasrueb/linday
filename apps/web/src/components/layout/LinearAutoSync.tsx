import { useAtomValue } from "@effect/atom-react";
import { linearAutoSyncAtom } from "@/atoms/linear";

/** Keeps Linear issues in step while the app is open: on start, every few minutes and on focus. Renders nothing. */
export function LinearAutoSync() {
  useAtomValue(linearAutoSyncAtom);
  return null;
}
