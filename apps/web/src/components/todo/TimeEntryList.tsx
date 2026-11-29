import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { isInterval, runningMs as runningMsOf, type TimeEntry } from "@linday/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { addTimeEntryFn, commandFn, rejectionReason } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { localTimeToMs } from "@/lib/time";
import { formatClock, formatMs } from "@/lib/format";

interface TimeEntryListProps {
  taskId: string;
  /** The day (YYYY-MM-DD) the entries belong to; new entries go on it. */
  day: string;
  entries: ReadonlyArray<TimeEntry>;
  /** Start of the running segment when it is on this day. */
  runningSinceMs: number | null;
}

const localZone = DateTime.zoneMakeLocal();

/** Start and end on `day`, or null while either is not a valid time. */
function range(day: string, start: string, end: string) {
  const startedAtMs = localTimeToMs(day, start, localZone);
  const endedAtMs = localTimeToMs(day, end, localZone);
  return startedAtMs !== null && endedAtMs !== null ? { _tag: "Interval" as const, startedAtMs, endedAtMs } : null;
}

const MESSAGES: Record<string, string> = {
  TimeOverlap: "This overlaps time already recorded.",
  InvalidInterval: "The end must be after the start and not in the future.",
  CrossesMidnight: "An entry stays within one day; add a second one for the rest.",
  ClockMovedBackwards: "The start cannot be before time already recorded.",
  OwnedByIntegration: "This time is managed by an integration.",
};

/** At most one entry is edited, or one added, at a time. */
type EditorState =
  | { mode: "idle" }
  | { mode: "editing"; entryId: string; start: string; end: string }
  | { mode: "editingRunning"; start: string }
  | { mode: "adding"; start: string; end: string };

const IDLE: EditorState = { mode: "idle" };

export function TimeEntryList({ taskId, day, entries, runningSinceMs }: TimeEntryListProps) {
  const now = useNow(runningSinceMs !== null);
  const runningMs = runningMsOf(runningSinceMs, now, localZone);
  const totalMs = entries.reduce((sum, entry) => sum + entry.durationMs, 0) + runningMs;
  const [expanded, setExpanded] = useState(false);
  const [editor, setEditor] = useState<EditorState>(IDLE);
  const [error, setError] = useState<string | null>(null);
  const runCommand = useAtomSet(commandFn, { mode: "promise" });
  const addEntry = useAtomSet(addTimeEntryFn, { mode: "promise" });

  /** Run a write; on failure keep the editor open and show why. */
  const attempt = async (write: () => Promise<unknown>) => {
    try {
      await write();
      setError(null);
      setEditor(IDLE);
    } catch (err) {
      const reason = rejectionReason(err);
      setError((reason && MESSAGES[reason]) ?? "This could not be saved.");
    }
  };

  const edited = editor.mode === "editing" ? range(day, editor.start, editor.end) : null;
  const added = editor.mode === "adding" ? range(day, editor.start, editor.end) : null;
  const correctedStart = editor.mode === "editingRunning" ? localTimeToMs(day, editor.start, localZone) : null;
  const count = entries.length + (runningSinceMs === null ? 0 : 1);

  return (
    <div>
      {/* Total time + expand toggle */}
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
      >
        {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
        <span className="font-medium">{formatMs(totalMs)}</span>
        <span className="text-muted-foreground">
          ({count} {count === 1 ? "entry" : "entries"})
        </span>
      </button>

      {expanded && (
        <div className="mt-1 flex flex-col gap-1 pl-2">
          {entries.map((entry) => (
            <div key={entry.id} className="flex items-center gap-1.5 text-xs">
              {editor.mode === "editing" && editor.entryId === entry.id ? (
                <>
                  <Input
                    value={editor.start}
                    onChange={(e) => setEditor({ ...editor, start: e.target.value })}
                    className="h-6 w-16 px-1 text-xs"
                    placeholder="HH:mm"
                  />
                  <span>-</span>
                  <Input
                    value={editor.end}
                    onChange={(e) => setEditor({ ...editor, end: e.target.value })}
                    className="h-6 w-16 px-1 text-xs"
                    placeholder="HH:mm"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-xs"
                    disabled={edited === null}
                    onClick={() =>
                      edited && attempt(() => runCommand({ _tag: "EditTimeEntry", entryId: entry.id, time: edited }))
                    }
                  >
                    Save
                  </Button>
                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setEditor(IDLE)}>
                    <X className="h-3 w-3" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">
                    {isInterval(entry)
                      ? `${formatClock(entry.startedAtMs)} - ${formatClock(entry.endedAtMs)}`
                      : entry.id.startsWith("everhour:")
                        ? "Added in Everhour"
                        : "Synced"}
                  </span>
                  <span className="font-medium">{formatMs(entry.durationMs)}</span>
                  {isInterval(entry) && (
                    <div className="ml-auto flex items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-5 w-5 p-0"
                        aria-label="Edit entry"
                        onClick={() =>
                          setEditor({
                            mode: "editing",
                            entryId: entry.id,
                            start: formatClock(entry.startedAtMs),
                            end: formatClock(entry.endedAtMs),
                          })
                        }
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Delete entry"
                            className="h-5 w-5 p-0 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-3" side="top" align="end">
                          <p className="mb-2 text-xs">Delete this time entry?</p>
                          <div className="flex justify-end gap-1.5">
                            <PopoverPrimitive.Close asChild>
                              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs">
                                Cancel
                              </Button>
                            </PopoverPrimitive.Close>
                            <Button
                              variant="destructive"
                              size="sm"
                              className="h-6 px-2 text-xs"
                              onClick={() => attempt(() => runCommand({ _tag: "DeleteTimeEntry", entryId: entry.id }))}
                            >
                              Delete
                            </Button>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </div>
                  )}
                </>
              )}
            </div>
          ))}

          {/* The running segment: only its start can change */}
          {runningSinceMs !== null && (
            <div className="flex items-center gap-1.5 text-xs">
              {editor.mode === "editingRunning" ? (
                <>
                  <Input
                    value={editor.start}
                    onChange={(e) => setEditor({ mode: "editingRunning", start: e.target.value })}
                    className="h-6 w-16 px-1 text-xs"
                    placeholder="HH:mm"
                  />
                  <span className="text-muted-foreground">- Running</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-xs"
                    disabled={correctedStart === null}
                    onClick={() =>
                      correctedStart !== null &&
                      attempt(() => runCommand({ _tag: "CorrectRunningStart", taskId, atMs: correctedStart }))
                    }
                  >
                    Save
                  </Button>
                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setEditor(IDLE)}>
                    <X className="h-3 w-3" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-amber-600">{formatClock(runningSinceMs)} - Running</span>
                  <span className="font-medium">{formatMs(runningMs)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-5 w-5 p-0"
                    aria-label="Edit running start"
                    onClick={() => setEditor({ mode: "editingRunning", start: formatClock(runningSinceMs) })}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                </>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}

          {/* Add entry */}
          {editor.mode === "adding" ? (
            <div className="flex items-center gap-1.5 text-xs">
              <Input
                value={editor.start}
                onChange={(e) => setEditor({ ...editor, start: e.target.value })}
                className="h-6 w-16 px-1 text-xs"
                placeholder="HH:mm"
              />
              <span>-</span>
              <Input
                value={editor.end}
                onChange={(e) => setEditor({ ...editor, end: e.target.value })}
                className="h-6 w-16 px-1 text-xs"
                placeholder="HH:mm"
              />
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs"
                disabled={added === null}
                onClick={() => added && attempt(() => addEntry({ taskId, time: added }))}
              >
                Add
              </Button>
              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setEditor(IDLE)}>
                <X className="h-3 w-3" />
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 justify-start gap-1 px-1 text-xs text-muted-foreground"
              onClick={() => {
                setError(null);
                setEditor({ mode: "adding", start: "", end: "" });
              }}
            >
              <Plus className="h-3 w-3" />
              Add entry
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
