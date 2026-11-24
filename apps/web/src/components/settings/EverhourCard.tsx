import { useCallback, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { connectEverhourFn, disconnectEverhourFn, everhourConnectionAtom, syncEverhourFn } from "@/atoms/everhour";
import type { EverhourConnection } from "@/integrations/everhour/EverhourSync";
import { desktop } from "@/lib/desktop";
import { formatClock, formatShortDate } from "@/lib/format";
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
      <p className="text-[12px] text-muted-foreground">
        The Everhour status in the top bar shows the timer, the week's totals and anything that needs you.
      </p>
      <div>
        <Button variant="ghost" size="sm" className="text-[12px] text-muted-foreground" onClick={() => disconnect()}>
          Disconnect
        </Button>
      </div>
    </div>
  );
}
