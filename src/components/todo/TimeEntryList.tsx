import { useState } from "react";
import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronRight, Pencil, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDuration } from "@/lib/format";
import { useTimer } from "@/hooks/useTimer";
import { db } from "@/lib/db";
import type { TimeEntry } from "@/lib/types";

interface TimeEntryListProps {
  todoId: string;
  timeEntries: TimeEntry[];
  onUpdate: () => void;
}

function formatTime(iso: string): string {
  return format(parseISO(iso), "HH:mm");
}

function entryDuration(entry: TimeEntry): number {
  if (entry.durationSeconds !== null) return entry.durationSeconds;
  if (entry.endedAt === null) {
    return Math.floor((Date.now() - new Date(entry.startedAt).getTime()) / 1000);
  }
  return 0;
}

export function TimeEntryList({ todoId, timeEntries, onUpdate }: TimeEntryListProps) {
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
    const baseDate = entry.startedAt.split("T")[0];
    const startedAt = `${baseDate}T${editStart}:00.000Z`;
    const endedAt = editEnd ? `${baseDate}T${editEnd}:00.000Z` : null;
    const durationSeconds = endedAt
      ? Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000)
      : null;

    await db.timeEntries.update(todoId, entry.id, {
      startedAt,
      endedAt,
      durationSeconds,
    });
    setEditingId(null);
    onUpdate();
  };

  const addEntry = async () => {
    if (!addStart || !addEnd) return;
    const today = new Date().toISOString().split("T")[0];
    const startedAt = `${today}T${addStart}:00.000Z`;
    const endedAt = `${today}T${addEnd}:00.000Z`;
    const durationSeconds = Math.round(
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    );

    await db.timeEntries.create(todoId, { startedAt, endedAt, durationSeconds });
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
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-5 w-5 p-0"
                    onClick={() => startEditing(entry)}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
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
