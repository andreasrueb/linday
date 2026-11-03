import { useEffect } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { commandFn, runningTimerAtom } from "@/atoms/data";
import type { DesktopBridge } from "@/lib/desktop";

/**
 * Keeps the desktop app's menu bar in step with the running timer, and pauses
 * a timer when the menu bar asks to. Renders nothing.
 */
export function DesktopSync({ bridge }: { bridge: DesktopBridge }) {
  const result = useAtomValue(runningTimerAtom);
  const runCommand = useAtomSet(commandFn, { mode: "promise" });

  // Only a loaded value is sent: while the query refreshes, the menu bar keeps
  // showing the last one instead of flickering off.
  const running = AsyncResult.isSuccess(result) ? result.value : undefined;
  useEffect(() => {
    if (running !== undefined) bridge.setRunningTimer(running);
  }, [bridge, running]);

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
