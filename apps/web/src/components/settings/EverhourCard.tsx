import { useCallback, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  connectEverhourFn,
  disconnectEverhourFn,
  everhourAttentionAtom,
  everhourConnectionAtom,
  resolveEverhourDayFn,
  syncEverhourFn,
} from "@/atoms/everhour";
import { useToday } from "@/atoms/today";
import type { EverhourAttention, EverhourConnection } from "@/integrations/everhour/EverhourSync";
import { desktop } from "@/lib/desktop";
import { formatClock, formatDay, formatDuration, formatMs, formatShortDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The message of an Everhour or Keychain error, or `fallback` for any other error. */
export const everhourMessage = (error: unknown, fallback: string): string =>
  Option.getOrElse(
    Option.map(
      Schema.decodeUnknownOption(
        Schema.Struct({
          _tag: Schema.Literals(["EverhourError", "SecretUnavailable", "EverhourDesktopOnly"]),
          message: Schema.String,
        }),
      )(error),
      (decoded) => decoded.message,
    ),
    () => fallback,
  );

/** Connects Everhour, where the company's time is booked; desktop app only. */
export function EverhourCard() {
  const connection = Option.getOrNull(
    AsyncResult.getOrElse(useAtomValue(everhourConnectionAtom), () => Option.none<EverhourConnection>()),
  );

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Everhour</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        Everhour holds your time. Starting a task here starts Everhour's timer on the same task, and a timer you start
        in Everhour runs here too. What the timer misses (time tracked offline, entries you add or change) follows in
        whole minutes, and time added in Everhour shows here. Time tracked before you connect counts as already in
        Everhour.
      </p>
      {desktop === undefined ? (
        <p className="mt-3 text-[12px] text-muted-foreground">Available in the desktop app.</p>
      ) : connection === null ? (
        <ConnectForm />
      ) : (
        <Connected connection={connection} />
      )}
    </div>
  );
}

function ConnectForm() {
  const connect = useAtomSet(connectEverhourFn, { mode: "promise" });
  const [apiKey, setApiKey] = useState("");
  const [state, setState] = useState<{ step: "idle" } | { step: "connecting" } | { step: "error"; message: string }>({
    step: "idle",
  });

  const handleConnect = useCallback(async () => {
    setState({ step: "connecting" });
    try {
      await connect(apiKey);
      setApiKey("");
      setState({ step: "idle" });
    } catch (error) {
      setState({ step: "error", message: everhourMessage(error, "Could not connect to Everhour.") });
    }
  }, [apiKey, connect]);

  return (
    <form
      className="mt-3 flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void handleConnect();
      }}
    >
      <label htmlFor="everhour-api-key" className="text-[12px] font-medium text-foreground">
        Everhour API key
      </label>
      <div className="flex gap-2">
        <Input
          id="everhour-api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          className="h-8 text-[12px]"
        />
        <Button type="submit" size="sm" className="text-[12px]" disabled={apiKey.trim() === "" || state.step === "connecting"}>
          {state.step === "connecting" ? "Connecting..." : "Connect Everhour"}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Find it in Everhour under Settings, My profile. Everhour has no read-only key: it can change anything you can
        change, so linday keeps it in the macOS Keychain and only books your own time on the tasks it matched.
      </p>
      {state.step === "error" && (
        <p role="alert" className="text-[12px] text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}

function Connected({ connection }: { connection: EverhourConnection }) {
  const sync = useAtomSet(syncEverhourFn, { mode: "promise" });
  const disconnect = useAtomSet(disconnectEverhourFn, { mode: "promise" });
  const [syncing, setSyncing] = useState(false);

  const handleSync = useCallback(async () => {
    setSyncing(true);
    try {
      await sync();
    } finally {
      setSyncing(false);
    }
  }, [sync]);

  return (
    <div className="mt-3 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="text-foreground">
          Connected to {connection.teamName} as {connection.userName}.
        </span>
        <Button variant="outline" size="sm" className="h-7 gap-1 text-[12px]" onClick={handleSync} disabled={syncing}>
          <RefreshCw className={cn("size-3", syncing && "animate-spin")} />
          Sync now
        </Button>
        <span className="text-muted-foreground">
          {connection.lastSyncAtMs === null
            ? "Not synced yet"
            : `Last synced ${formatShortDate(connection.lastSyncAtMs)}, ${formatClock(connection.lastSyncAtMs)}`}
        </span>
      </div>
      {connection.lastError !== null && (
        <p role="alert" className="text-[12px] text-destructive">
          {connection.lastError}
        </p>
      )}
      <Attention />
      <div>
        <Button variant="ghost" size="sm" className="text-[12px] text-muted-foreground" onClick={() => disconnect()}>
          Disconnect
        </Button>
      </div>
    </div>
  );
}

/** Changes Everhour refused, tasks waiting for an Everhour task, and Everhour time linday has no task for. */
function Attention() {
  const attention = AsyncResult.getOrElse(
    useAtomValue(everhourAttentionAtom),
    (): EverhourAttention => ({ refused: [], unmatched: [], elsewhere: [] }),
  );
  const resolve = useAtomSet(resolveEverhourDayFn, { mode: "promise" });
  const today = useToday();

  const inSync = attention.refused.length === 0 && attention.unmatched.length === 0;

  return (
    <div className="flex flex-col gap-4">
      {inSync && <p className="text-[12px] text-muted-foreground">Everything you tracked is in Everhour.</p>}
      {attention.refused.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="text-[12px] font-medium text-foreground">Not in Everhour</h4>
          <ul className="flex flex-col divide-y rounded border">
            {attention.refused.map((day) => (
              <li key={`${day.taskId}:${day.day}`} className="flex flex-col gap-1 px-3 py-2 text-[12px]">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium text-foreground">{day.title ?? "Deleted task"}</span>
                  <span className="text-muted-foreground">{formatDay(day.day, today)}</span>
                  <span className="text-muted-foreground">
                    &middot; linday {formatMs(day.localMs)}, sent {formatDuration(day.bookedS)}
                  </span>
                </div>
                {day.note !== null && <p className="text-muted-foreground">{day.note}</p>}
                <div className="flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[12px]"
                    onClick={() => resolve({ taskId: day.taskId, day: day.day, how: "accept" })}
                  >
                    Leave it
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-[12px]"
                    onClick={() => resolve({ taskId: day.taskId, day: day.day, how: "retry" })}
                  >
                    Try again
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {attention.unmatched.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="text-[12px] font-medium text-foreground">Waiting for an Everhour task</h4>
          <p className="text-[11px] text-muted-foreground">
            Tasks from Linear find their Everhour task by the issue key once it exists. Choose one for the others, or
            choose not to book them.
          </p>
          <ul className="flex flex-col divide-y rounded border">
            {attention.unmatched.map((task) => (
              <li key={task.taskId} className="flex items-baseline gap-2 px-3 py-2 text-[12px]">
                <Link to="/todo/$id" params={{ id: task.taskId }} className="font-medium text-foreground hover:underline">
                  {task.title}
                </Link>
                <span className="text-muted-foreground">
                  {formatMs(task.localMs)} on {task.days} {task.days === 1 ? "day" : "days"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {attention.elsewhere.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="text-[12px] font-medium text-foreground">Other time in Everhour</h4>
          <p className="text-[11px] text-muted-foreground">
            Your time in Everhour this week on tasks linday has none for.
          </p>
          <ul className="flex flex-col divide-y rounded border">
            {attention.elsewhere.map((time) => (
              <li key={`${time.everhourTaskName}:${time.day}`} className="flex items-baseline gap-2 px-3 py-2 text-[12px]">
                <span className="text-foreground">{time.everhourTaskName}</span>
                <span className="text-muted-foreground">
                  {formatDay(time.day, today)} &middot; {formatDuration(time.seconds)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
