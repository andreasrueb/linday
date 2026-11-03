import { useState } from "react";
import { useAtomSet } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { createTimeEntryFn, deleteTimeEntryFn, updateTimeEntryFn } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useToday } from "@/atoms/today";
import { localTimeToIso, trackedSeconds } from "@/data/time";
import { formatClock, formatDuration, localDayOf } from "@/lib/format";
import type { TimeEntry } from "@/lib/types";

interface TimeEntryListProps {
  cycleItemId: string;
  /** The cycle date (YYYY-MM-DD) — used as the base date when adding entries. */
  cycleDate?: string;
  timeEntries: ReadonlyArray<TimeEntry>;
}

const localZone = DateTime.zoneMakeLocal();

/** A typed local time on `day` as an ISO instant, or null if it is not a valid time. */
const toInstant = (day: string, time: string) => localTimeToIso(day, time, localZone);

/** Start and end as ISO strings, or null while either is not a valid time. */
function entryRange(day: string, start: string, end: string) {
  const startedAt = toInstant(day, start);
  const endedAt = toInstant(day, end);
  return startedAt && endedAt ? { startedAt, endedAt } : null;
}

/** At most one entry is edited, or one added, at a time. */
type EditorState =
  | { mode: "idle" }
  | { mode: "editing"; entryId: string; start: string; end: string }
  | { mode: "adding"; start: string; end: string };

const IDLE: EditorState = { mode: "idle" };

export function TimeEntryList({ cycleItemId, cycleDate, timeEntries }: TimeEntryListProps) {
  const now = useNow(timeEntries.some((entry) => entry.endedAt === null));
  const elapsed = trackedSeconds(timeEntries, now);
  const today = useToday();
  const [expanded, setExpanded] = useState(false);
  const [editor, setEditor] = useState<EditorState>(IDLE);
  const [error, setError] = useState<string | null>(null);
  const updateEntry = useAtomSet(updateTimeEntryFn, { mode: "promise" });
  const createEntry = useAtomSet(createTimeEntryFn, { mode: "promise" });
  const removeEntry = useAtomSet(deleteTimeEntryFn, { mode: "promise" });

  /** Run a write; on failure keep the editor open and show why. */
  const attempt = async (write: () => Promise<unknown>) => {
    try {
      await write();
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const startEditing = (entry: TimeEntry) => {
    setEditor({
      mode: "editing",
      entryId: entry.id,
      start: formatClock(entry.startedAt),
      end: entry.endedAt ? formatClock(entry.endedAt) : "",
    });
    setError(null);
  };

  // A running entry keeps running: only its start can change. It stops when
  // the item leaves In Progress.
  const editedTimes = (entry: TimeEntry) => {
    if (editor.mode !== "editing") return null;
    if (entry.endedAt === null) {
      const startedAt = toInstant(localDayOf(entry.startedAt), editor.start);
      return startedAt ? { startedAt, endedAt: null } : null;
    }
    return entryRange(localDayOf(entry.startedAt), editor.start, editor.end);
  };

  const saveEdit = async (entry: TimeEntry) => {
    const times = editedTimes(entry);
    if (!times) return;
    if (await attempt(() => updateEntry({ cycleItemId, id: entry.id, ...times }))) {
      setEditor(IDLE);
    }
  };

  const deleteEntry = async (entryId: string) => {
    await attempt(() => removeEntry({ cycleItemId, id: entryId }));
  };

  const addDay = cycleDate ?? today;
  const addedTimes =
    editor.mode === "adding" ? entryRange(addDay, editor.start, editor.end) : null;

  const addEntry = async () => {
    if (!addedTimes) return;
    if (await attempt(() => createEntry({ cycleItemId, ...addedTimes }))) {
      setEditor(IDLE);
    }
  };

  return (
    <div>
      {/* Total time + expand toggle */}
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-sm hover:bg-accent rounded-sm"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="font-medium">{formatDuration(elapsed)}</span>
        <span className="text-muted-foreground">
          ({timeEntries.length} {timeEntries.length === 1 ? "entry" : "entries"})
        </span>
      </button>

      {expanded && (
        <div className="mt-1 flex flex-col gap-1 pl-2">
          {timeEntries.map((entry) => (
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
                  {entry.endedAt === null ? (
                    <span className="text-muted-foreground">Running</span>
                  ) : (
                    <Input
                      value={editor.end}
                      onChange={(e) => setEditor({ ...editor, end: e.target.value })}
                      className="h-6 w-16 px-1 text-xs"
                      placeholder="HH:mm"
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-xs"
                    disabled={editedTimes(entry) === null}
                    onClick={() => saveEdit(entry)}
                  >
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0"
                    onClick={() => {
                    setEditor(IDLE);
                    setError(null);
                  }}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">
                    {formatClock(entry.startedAt)}
                    {" - "}
                    {entry.endedAt ? formatClock(entry.endedAt) : "Running"}
                  </span>
                  <span className="font-medium">{formatDuration(trackedSeconds([entry], now))}</span>
                  <div className="ml-auto flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 w-5 p-0"
                      onClick={() => startEditing(entry)}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-5 w-5 p-0 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-3" side="top" align="end">
                        <p className="text-xs mb-2">Delete this time entry?</p>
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
                            onClick={() => deleteEntry(entry.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </>
              )}
            </div>
          ))}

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
                disabled={addedTimes === null}
                onClick={addEntry}
              >
                Add
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                onClick={() => {
                    setEditor(IDLE);
                    setError(null);
                  }}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 justify-start gap-1 px-1 text-xs text-muted-foreground"
              onClick={() => setEditor({ mode: "adding", start: "", end: "" })}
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
