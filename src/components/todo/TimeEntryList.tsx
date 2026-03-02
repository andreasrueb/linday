import { useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { formatDuration } from "@/lib/format";
import { useTimer } from "@/hooks/useTimer";
import { db } from "@/lib/db";
import type { TimeEntry } from "@/lib/types";

interface TimeEntryListProps {
  cycleItemId: string;
  /** The cycle date (YYYY-MM-DD) — used as the base date when adding entries. */
  cycleDate?: string;
  timeEntries: TimeEntry[];
  onUpdate: () => void;
}

function formatTime(iso: string): string {
  return format(parseISO(iso), "HH:mm");
}

/** Build a UTC ISO string from a date string (YYYY-MM-DD) and local HH:mm. */
function localTimeToISO(dateStr: string, hhmm: string): string {
  const parts = hhmm.split(":").map(Number);
  const h = parts[0] ?? 0;
  const m = parts[1] ?? 0;
  const d = new Date(dateStr);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

function entryDuration(entry: TimeEntry): number {
  if (entry.durationSeconds !== null) return entry.durationSeconds;
  if (entry.endedAt === null) {
    return Math.floor((Date.now() - new Date(entry.startedAt).getTime()) / 1000);
  }
  return 0;
}

export function TimeEntryList({ cycleItemId, cycleDate, timeEntries, onUpdate }: TimeEntryListProps) {
  const elapsed = useTimer(timeEntries);
  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [adding, setAdding] = useState(false);
  const [addStart, setAddStart] = useState("");
  const [addEnd, setAddEnd] = useState("");

  const startEditing = (entry: TimeEntry) => {
    setEditingId(entry.id);
    setEditStart(formatTime(entry.startedAt));
    setEditEnd(entry.endedAt ? formatTime(entry.endedAt) : "");
  };

  const saveEdit = async (entry: TimeEntry) => {
    const baseDate = format(parseISO(entry.startedAt), "yyyy-MM-dd");
    const startedAt = localTimeToISO(baseDate, editStart);
    const endedAt = editEnd ? localTimeToISO(baseDate, editEnd) : null;
    const durationSeconds = endedAt
      ? Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000)
      : null;

    await db.timeEntries.update(cycleItemId, entry.id, {
      startedAt,
      endedAt,
      durationSeconds,
    });
    setEditingId(null);
    onUpdate();
  };

  const deleteEntry = async (entryId: string) => {
    await db.timeEntries.delete(cycleItemId, entryId);
    onUpdate();
  };

  const addEntry = async () => {
    if (!addStart || !addEnd) return;
    const baseDate = cycleDate ?? format(new Date(), "yyyy-MM-dd");
    const startedAt = localTimeToISO(baseDate, addStart);
    const endedAt = localTimeToISO(baseDate, addEnd);
    const durationSeconds = Math.round(
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    );

    await db.timeEntries.create(cycleItemId, { startedAt, endedAt, durationSeconds });
    setAdding(false);
    setAddStart("");
    setAddEnd("");
    onUpdate();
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
              {editingId === entry.id ? (
                <>
                  <Input
                    value={editStart}
                    onChange={(e) => setEditStart(e.target.value)}
                    className="h-6 w-16 px-1 text-xs"
                    placeholder="HH:mm"
                  />
                  <span>-</span>
                  <Input
                    value={editEnd}
                    onChange={(e) => setEditEnd(e.target.value)}
                    className="h-6 w-16 px-1 text-xs"
                    placeholder="HH:mm"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-xs"
                    onClick={() => saveEdit(entry)}
                  >
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0"
                    onClick={() => setEditingId(null)}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">
                    {formatTime(entry.startedAt)}
                    {" - "}
                    {entry.endedAt ? formatTime(entry.endedAt) : "Running"}
                  </span>
                  <span className="font-medium">{formatDuration(entryDuration(entry))}</span>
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

          {/* Add entry */}
          {adding ? (
            <div className="flex items-center gap-1.5 text-xs">
              <Input
                value={addStart}
                onChange={(e) => setAddStart(e.target.value)}
                className="h-6 w-16 px-1 text-xs"
                placeholder="HH:mm"
              />
              <span>-</span>
              <Input
                value={addEnd}
                onChange={(e) => setAddEnd(e.target.value)}
                className="h-6 w-16 px-1 text-xs"
                placeholder="HH:mm"
              />
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs"
                onClick={addEntry}
              >
                Add
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                onClick={() => setAdding(false)}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 justify-start gap-1 px-1 text-xs text-muted-foreground"
              onClick={() => setAdding(true)}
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
