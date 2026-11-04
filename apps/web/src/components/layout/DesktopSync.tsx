import { useEffect } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { commandFn, runningTimerAtom } from "@/atoms/data";
import { linearKeysAtom } from "@/atoms/linear";
import type { DesktopBridge } from "@/lib/desktop";

/**
 * Keeps the desktop app's menu bar in step with the running timer, and pauses
 * a timer when the menu bar asks to. Renders nothing.
 */
export function DesktopSync({ bridge }: { bridge: DesktopBridge }) {
  const result = useAtomValue(runningTimerAtom);
  const keysResult = useAtomValue(linearKeysAtom);
  const runCommand = useAtomSet(commandFn, { mode: "promise" });

  // Only loaded values are sent: while a query refreshes, the menu bar keeps
  // showing the last timer instead of flickering off or to the title.
  const running = AsyncResult.isSuccess(result) ? result.value : undefined;
  const keys = AsyncResult.isSuccess(keysResult) ? keysResult.value : undefined;
  const ticketKey = running && keys ? (keys.get(running.taskId) ?? null) : null;
  const loaded = running !== undefined && keys !== undefined;
  useEffect(() => {
    if (loaded) bridge.setRunningTimer(running === null ? null : { ...running, ticketKey });
  }, [bridge, loaded, running, ticketKey]);

  useEffect(
    () =>
      bridge.onPauseRequested((taskId) => {
        // A timer that stopped meanwhile is refused; the menu bar is already up to date.
        runCommand({ _tag: "Pause", taskId }).catch(() => undefined);
      }),
    [bridge, runCommand],
  );

  return null;
}
