import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import { everhourConnectionAtom } from "@/atoms/everhour";

/**
 * Shows the last Everhour sync problem (a revoked key, Everhour down, a timer
 * stopped elsewhere) where it is seen without opening Settings.
 */
export function EverhourStatus() {
  const connection = AsyncResult.getOrElse(useAtomValue(everhourConnectionAtom), () => Option.none());
  if (Option.isNone(connection) || connection.value.lastError === null) return null;
  return (
    <Link
      to="/settings"
      title={connection.value.lastError}
      className="mb-1 flex items-start gap-2 rounded px-2 py-1 text-[12px] text-destructive hover:bg-sidebar-accent/60"
    >
      <AlertTriangle className="mt-0.5 size-[14px] shrink-0" />
      <span className="line-clamp-2">Everhour: {connection.value.lastError}</span>
    </Link>
  );
}
