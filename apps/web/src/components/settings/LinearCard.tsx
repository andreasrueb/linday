import { useCallback, useMemo, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  connectLinearFn,
  disconnectLinearFn,
  linearConnectionAtom,
  linearTeamsAtom,
  setLinearTeamsFn,
  syncLinearFn,
} from "@/atoms/linear";
import type { LinearConnection } from "@/integrations/linear/LinearSync";
import { formatClock, formatShortDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The message of a `LinearError` or `SecretUnavailable`, or `fallback` for any other error. */
const linearMessage = (error: unknown, fallback: string): string =>
  Option.getOrElse(
    Option.map(
      Schema.decodeUnknownOption(
        Schema.Struct({ _tag: Schema.Literals(["LinearError", "SecretUnavailable"]), message: Schema.String }),
      )(error),
      (decoded) => decoded.message,
    ),
    () => fallback,
  );

/** Connects Linear with a read-only key and chooses whose issues become tasks. */
export function LinearCard() {
  const connection = Option.getOrNull(
    AsyncResult.getOrElse(useAtomValue(linearConnectionAtom), () => Option.none<LinearConnection>()),
  );

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Linear</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        Your Linear issues show up as tasks. Title and description come from Linear. linday only reads from
        Linear and never changes anything there.
      </p>
      {connection === null ? <ConnectForm /> : <Connected connection={connection} />}
    </div>
  );
}

function ConnectForm() {
  const connect = useAtomSet(connectLinearFn, { mode: "promise" });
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
      setState({ step: "error", message: linearMessage(error, "Could not connect to Linear.") });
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
      <label htmlFor="linear-api-key" className="text-[12px] font-medium text-foreground">
        Personal API key
      </label>
      <div className="flex gap-2">
        <Input
          id="linear-api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder="lin_api_..."
          className="h-8 text-[12px]"
        />
        <Button type="submit" size="sm" className="text-[12px]" disabled={apiKey.trim() === "" || state.step === "connecting"}>
          {state.step === "connecting" ? "Connecting..." : "Connect"}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Create one in Linear under Settings, Security &amp; access. Give it only the Read permission, and limit it to
        the teams you need.
      </p>
      {state.step === "error" && (
        <p role="alert" className="text-[12px] text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}

function Connected({ connection }: { connection: LinearConnection }) {
  const sync = useAtomSet(syncLinearFn, { mode: "promise" });
  const disconnect = useAtomSet(disconnectLinearFn, { mode: "promise" });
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
          Connected to {connection.organizationName} as {connection.viewerName}.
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
      <TeamPicker selected={connection.unassignedTeamIds} />
      <div>
        <Button variant="ghost" size="sm" className="text-[12px] text-muted-foreground" onClick={() => disconnect()}>
          Disconnect
        </Button>
      </div>
    </div>
  );
}

/** Teams whose unassigned issues count as mine. */
function TeamPicker({ selected }: { selected: ReadonlyArray<string> }) {
  const teamsResult = useAtomValue(linearTeamsAtom);
  const setTeams = useAtomSet(setLinearTeamsFn, { mode: "promise" });
  const sync = useAtomSet(syncLinearFn);
  const [filter, setFilter] = useState("");
  // The choice shows at once; the saved one replaces it once it is written.
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const current = pending ?? selected;
  const chosen = useMemo(() => new Set(current), [current]);

  const toggle = (teamId: string) => {
    const next = chosen.has(teamId) ? current.filter((id) => id !== teamId) : [...current, teamId];
    setPending(next);
    // Synced right away, so issues of an unticked team leave the backlog now.
    setTeams(next)
      .then(() => sync())
      .finally(() => setPending(null));
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-[12px] font-medium text-foreground">Unassigned issues are mine in</legend>
      <p className="text-[11px] text-muted-foreground">
        Issues assigned to you are always imported. Pick the teams where unassigned issues are your work too. An
        issue that is no longer yours leaves the backlog, unless you tracked time on it.
      </p>
      {AsyncResult.match(teamsResult, {
        onInitial: () => <p className="text-[12px] text-muted-foreground">Loading teams...</p>,
        onFailure: ({ cause }) => (
          <p role="alert" className="text-[12px] text-destructive">
            {linearMessage(Cause.squash(cause), "Could not load the teams.")}
          </p>
        ),
        onSuccess: ({ value: teams }) => {
          const needle = filter.trim().toLowerCase();
          const shown = teams
            .filter((team) => needle === "" || `${team.key} ${team.name}`.toLowerCase().includes(needle))
            .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
          return (
            <>
              <Input
                aria-label="Filter teams"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Filter teams..."
                className="h-8 text-[12px]"
              />
              <div className="max-h-56 overflow-y-auto rounded border">
                {shown.map((team) => (
                  <label
                    key={team.id}
                    className="flex cursor-pointer items-center gap-2 border-b border-border/50 px-2 py-1.5 text-[12px] last:border-b-0 hover:bg-accent/40"
                  >
                    <input type="checkbox" checked={chosen.has(team.id)} onChange={() => toggle(team.id)} />
                    <span className="w-12 shrink-0 font-mono text-[11px] text-muted-foreground">{team.key}</span>
                    <span className="truncate">{team.name}</span>
                  </label>
                ))}
              </div>
            </>
          );
        },
      })}
    </fieldset>
  );
}
