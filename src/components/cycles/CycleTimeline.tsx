import { useMemo } from "react";
import { isToday, parseISO } from "date-fns";
import { useCycleTimeEntries } from "@/hooks/useCycleTimeEntries";
import { cn } from "@/lib/utils";
import type { CycleTimeEntry, TodoStatus } from "@/lib/types";

interface CycleTimelineProps {
  cycleId: string;
}

/** Map todo status to a Tailwind background color class */
function statusColor(status: TodoStatus): string {
  switch (status) {
    case "in_progress":
      return "bg-amber-400";
    case "done":
      return "bg-green-500";
    case "todo":
      return "bg-blue-300";
    case "backlog":
    default:
      return "bg-muted-foreground/30";
  }
}

/** Parse an ISO string into a fractional hour (e.g. 9:30 → 9.5) */
function toHour(iso: string): number {
  const d = new Date(iso);
  return d.getHours() + d.getMinutes() / 60;
}

/** Round down to nearest hour */
function floorHour(h: number): number {
  return Math.floor(h);
}

/** Round up to nearest hour */
function ceilHour(h: number): number {
  return Math.ceil(h);
}

interface TimelineBar {
  entry: CycleTimeEntry;
  startHour: number;
  endHour: number;
  row: number; // vertical lane (for overlapping entries)
}

/**
 * Assign rows (lanes) to bars so overlapping time entries don't stack on top
 * of each other. Simple greedy algorithm.
 */
function assignRows(bars: Omit<TimelineBar, "row">[]): TimelineBar[] {
  const result: TimelineBar[] = [];
  // Track the end hour of each row
  const rowEnds: number[] = [];

  for (const bar of bars) {
    let assigned = false;
    for (let r = 0; r < rowEnds.length; r++) {
      if (bar.startHour >= rowEnds[r]) {
        rowEnds[r] = bar.endHour;
        result.push({ ...bar, row: r });
        assigned = true;
        break;
      }
    }
    if (!assigned) {
      result.push({ ...bar, row: rowEnds.length });
      rowEnds.push(bar.endHour);
    }
  }

  return result;
}

export function CycleTimeline({ cycleId }: CycleTimelineProps) {
  const { entries, loading } = useCycleTimeEntries(cycleId);
  const isTodayCycle = isToday(parseISO(cycleId));
  const nowHour = toHour(new Date().toISOString());

  const { bars, minHour, maxHour, totalRows, hours } = useMemo(() => {
    if (entries.length === 0) {
      // Default range 9am–5pm
      const min = 9;
      const max = 17;
      return {
        bars: [] as TimelineBar[],
        minHour: min,
        maxHour: max,
        totalRows: 0,
        hours: Array.from({ length: max - min + 1 }, (_, i) => min + i),
      };
    }

    // Compute the hour range from the data
    let min = Infinity;
    let max = -Infinity;

    const rawBars = entries.map((entry) => {
      const startHour = toHour(entry.startedAt);
      const endHour = entry.endedAt
        ? toHour(entry.endedAt)
        : isTodayCycle
          ? nowHour
          : startHour + 0.1; // tiny sliver for entries with no end outside of today

      min = Math.min(min, startHour);
      max = Math.max(max, endHour);

      return { entry, startHour, endHour };
    });

    // Extend to "now" for today
    if (isTodayCycle) {
      max = Math.max(max, nowHour);
    }

    const flooredMin = floorHour(min);
    const ceiledMax = ceilHour(max);

    const assigned = assignRows(rawBars);
    const totalRows = assigned.reduce((m, b) => Math.max(m, b.row + 1), 0);

    return {
      bars: assigned,
      minHour: flooredMin,
      maxHour: ceiledMax,
      totalRows,
      hours: Array.from(
        { length: ceiledMax - flooredMin + 1 },
        (_, i) => flooredMin + i,
      ),
    };
  }, [entries, isTodayCycle, nowHour]);

  if (loading) {
    return (
      <div className="flex h-16 items-center justify-center text-[11px] text-muted-foreground">
        Loading timeline...
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="flex h-16 items-center justify-center text-[11px] text-muted-foreground">
        No time entries yet
      </div>
    );
  }

  const totalHours = maxHour - minHour;
  const barHeight = 22;
  const barGap = 2;
  const timelineHeight = totalRows * (barHeight + barGap) + barGap;

  /** Convert an hour value to a percentage position */
  function hourToPercent(h: number): number {
    if (totalHours === 0) return 0;
    return ((h - minHour) / totalHours) * 100;
  }

  function formatHourLabel(h: number): string {
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    const ampm = h < 12 || h === 24 ? "am" : "pm";
    return `${hour12}${ampm}`;
  }

  return (
    <div className="space-y-1">
      {/* Timeline container */}
      <div className="relative" style={{ height: timelineHeight + 20 }}>
        {/* Hour grid lines and labels */}
        {hours.map((h) => {
          const left = hourToPercent(h);
          return (
            <div
              key={h}
              className="absolute top-0"
              style={{ left: `${left}%`, height: timelineHeight }}
            >
              <div className="h-full w-px bg-border/60" />
            </div>
          );
        })}

        {/* Time entry bars */}
        {bars.map((bar) => {
          const left = hourToPercent(bar.startHour);
          const right = hourToPercent(bar.endHour);
          const width = Math.max(right - left, 0.5); // min width for visibility
          const top = barGap + bar.row * (barHeight + barGap);

          return (
            <div
              key={bar.entry.id}
              className={cn(
                "absolute flex items-center overflow-hidden rounded px-1.5 text-[10px] font-medium text-white",
                statusColor(bar.entry.todoStatus),
              )}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                top,
                height: barHeight,
              }}
              title={bar.entry.todoTitle}
            >
              <span className="truncate">{bar.entry.todoTitle}</span>
            </div>
          );
        })}

        {/* "Now" marker line */}
        {isTodayCycle && nowHour >= minHour && nowHour <= maxHour && (
          <div
            className="absolute top-0 z-10 w-px border-l border-dashed border-destructive"
            style={{
              left: `${hourToPercent(nowHour)}%`,
              height: timelineHeight,
            }}
          />
        )}

        {/* Hour labels below bars */}
        {hours.map((h) => {
          const left = hourToPercent(h);
          return (
            <div
              key={`label-${h}`}
              className="absolute text-[10px] text-muted-foreground"
              style={{
                left: `${left}%`,
                top: timelineHeight + 4,
                transform: "translateX(-50%)",
              }}
            >
              {formatHourLabel(h)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
