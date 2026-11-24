import { useCallback, useState } from "react";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { everhourMessage } from "@/components/settings/EverhourCard";
import {
  chooseEverhourTaskFn,
  clearEverhourTaskFn,
  everhourConnectionAtom,
  everhourLinkAtom,
  searchEverhourTasksFn,
} from "@/atoms/everhour";
import type { EverhourTaskRef } from "@/integrations/everhour/plan";

/**
 * Where the task's time goes in Everhour. Only shown while Everhour is
 * connected. A task from Linear finds its Everhour task by the issue key; any
 * task can be pointed at another one, or kept out of Everhour.
 */
export function EverhourTaskPicker({ taskId, fromLinear }: { taskId: string; fromLinear: boolean }) {
  const connected = Option.isSome(AsyncResult.getOrElse(useAtomValue(everhourConnectionAtom), () => Option.none()));
  const link = Option.getOrNull(AsyncResult.getOrElse(useAtomValue(everhourLinkAtom(taskId)), () => Option.none()));
  const choose = useAtomSet(chooseEverhourTaskFn, { mode: "promise" });
  const clear = useAtomSet(clearEverhourTaskFn, { mode: "promise" });
  const [searching, setSearching] = useState(false);

  if (!connected) return null;

  const pick = (task: EverhourTaskRef | null) => {
    setSearching(false);
    void choose({ taskId, task });
  };

  return (
    <div>
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Everhour</span>
      <div className="mt-1 flex flex-col gap-1.5 px-2 text-[12px]">
        {link === null ? (
          <span className="text-muted-foreground">
            {fromLinear ? "Matched by the issue key once the Everhour task exists." : "No Everhour task chosen."}
          </span>
        ) : link.everhourTaskName === null ? (
          <span className="text-muted-foreground">Not booked to Everhour.</span>
        ) : (
          <span className="text-foreground">
            {link.everhourTaskName}
            {link.matchedBy === "key" && <span className="text-muted-foreground"> (by issue key)</span>}
          </span>
        )}
        {searching ? (
          <EverhourTaskSearch onPick={pick} onCancel={() => setSearching(false)} />
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={() => setSearching(true)}>
              {link?.everhourTaskId ? "Change" : "Choose task"}
            </Button>
            {link?.matchedBy !== "skipped" && (
              <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => pick(null)}>
                Don't book
              </Button>
            )}
            {link !== null && link.matchedBy !== "key" && fromLinear && (
              <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => void clear(taskId)}>
                Match by key
              </Button>
            )}
          </div>
        )}
        {link?.everhourTaskId && (
          <span className="text-[11px] text-muted-foreground">Time already in Everhour stays where it is.</span>
        )}
      </div>
    </div>
  );
}

/** Searches Everhour's tasks by name or key and hands the chosen one to `onPick`. */
export function EverhourTaskSearch({ onPick, onCancel }: { onPick: (task: EverhourTaskRef) => void; onCancel: () => void }) {
  const search = useAtomSet(searchEverhourTasksFn, { mode: "promise" });
  const [query, setQuery] = useState("");
  const [state, setState] = useState<
    | { step: "idle" }
    | { step: "searching" }
    | { step: "found"; tasks: ReadonlyArray<EverhourTaskRef> }
    | { step: "error"; message: string }
  >({ step: "idle" });

  const handleSearch = useCallback(async () => {
    setState({ step: "searching" });
    try {
      setState({ step: "found", tasks: await search(query) });
    } catch (error) {
      setState({ step: "error", message: everhourMessage(error, "Could not search Everhour.") });
    }
  }, [query, search]);

  return (
    <div className="flex flex-col gap-1.5">
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSearch();
        }}
      >
        <Input
          aria-label="Search Everhour tasks"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Task name or key..."
          className="h-7 text-[12px]"
        />
        <Button type="submit" size="sm" className="h-7 text-[12px]" disabled={query.trim() === "" || state.step === "searching"}>
          Search
        </Button>
      </form>
      {state.step === "error" && (
        <p role="alert" className="text-destructive">
          {state.message}
        </p>
      )}
      {state.step === "found" &&
        (state.tasks.length === 0 ? (
          <p className="text-muted-foreground">No Everhour task found.</p>
        ) : (
          <ul className="max-h-56 overflow-y-auto rounded border">
            {state.tasks.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  onClick={() => onPick(task)}
                  className="w-full border-b border-border/50 px-2 py-1.5 text-left last:border-b-0 hover:bg-accent/40"
                >
                  {task.name}
                  {!task.open && <span className="text-muted-foreground"> (closed)</span>}
                </button>
              </li>
            ))}
          </ul>
        ))}
      <div>
        <Button variant="ghost" size="sm" className="h-7 text-[12px] text-muted-foreground" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
