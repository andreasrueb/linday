import { useNavigate } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProgressRing } from "./ProgressRing";
import { CycleChart } from "./CycleChart";
import { CycleStatsPanel } from "./CycleStatsPanel";
import { workdayPlanOn } from "@linday/shared";
import { TimeOffBadge } from "@/components/day/TimeOffChip";
import { useDayOff, useWorkSchedules } from "@/atoms/schedule";
import { useToday } from "@/atoms/today";
import { dayPhase } from "@/lib/time";
import { dayParts, formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DayStat } from "@/data/Reads";

interface CycleRowProps {
  stat: DayStat;
  expanded?: boolean;
  onToggle?: () => void;
  isFirst?: boolean;
  isLast?: boolean;
}

export function CycleRow({
  stat,
  expanded = false,
  onToggle,
  isFirst = false,
  isLast = false,
}: CycleRowProps) {
  const navigate = useNavigate();
  const today = useToday();
  // The chart shows the day as the schedule has it; time off, which has no time of day, does not move it.
  const plan = workdayPlanOn(useWorkSchedules(), stat.day);
  const dayOff = useDayOff(stat.day);
  const date = dayParts(stat.day);
  const phase = dayPhase(stat.day, today);
  const isCurrent = phase === "today";
  const isFutureDay = phase === "future";
  const completionPct =
    stat.plannedTasks > 0 ? Math.min(100, Math.round((stat.completedTasks / stat.plannedTasks) * 100)) : 0;
  const isComplete = stat.plannedTasks > 0 && stat.completedTasks >= stat.plannedTasks;

  const dotVariant = isCurrent
    ? "current"
    : isComplete
      ? "complete"
      : isFutureDay
        ? "future"
        : "default";

  const ringVariant = isComplete
    ? "complete"
    : isCurrent
      ? "current"
      : "default";

  return (
    <div className="relative flex">
      {/* Left: Date label + timeline dot */}
      <div className="flex w-16 shrink-0 items-start pt-px">
        {/* Date label — short format like Linear: "Feb 26" */}
        <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
          {date.month}
          <br />
          {date.day}
        </span>

        {/* Timeline spine */}
        <div className="relative ml-2 flex w-3 shrink-0 flex-col items-center self-stretch">
          {/* Top connector */}
          {!isFirst && (
            <div className="absolute top-0 h-[9px] w-px bg-border" />
          )}
          {/* Dot */}
          <div
            className={cn(
              "relative z-10 mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full",
              dotVariant === "current" && "bg-primary",
              dotVariant === "complete" && "bg-green-500",
              dotVariant === "future" && "border-2 border-border bg-background",
              dotVariant === "default" && "bg-muted-foreground/40",
            )}
          />
          {/* Bottom connector */}
          {!isLast && (
            <div className="w-px flex-1 bg-border" />
          )}
        </div>
      </div>

      {/* Right: Content area — full width */}
      <div className="min-w-0 flex-1 pb-6 pl-3">
        {/* Clickable header row */}
        <button
          onClick={onToggle}
          className="flex w-full items-center gap-3 py-0.5 transition-colors hover:opacity-80"
        >
          {/* Cycle icon + name */}
          <span className="shrink-0 text-[13px] font-medium text-foreground">
            {formatDay(stat.day, today)}
          </span>

          {/* Status badge */}
          {isCurrent ? (
            <Badge className="bg-blue-500/15 text-blue-600 hover:bg-blue-500/20 border-blue-500/20 text-[10px] px-1.5 py-0">
              Current
            </Badge>
          ) : isComplete ? (
            <Badge className="bg-green-500/15 text-green-600 hover:bg-green-500/20 border-green-500/20 text-[10px] px-1.5 py-0">
              Completed
            </Badge>
          ) : null}
          {dayOff !== null && <TimeOffBadge off={dayOff} />}

          {/* Right-aligned stats */}
          <div className="ml-auto flex items-center gap-4">
            <ProgressRing
              value={completionPct}
              size={18}
              strokeWidth={2}
              variant={ringVariant}
            />
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {stat.completedTasks} {isComplete ? "completed" : "done"}
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {stat.plannedTasks} planned
            </span>
          </div>
        </button>

        {/* Expanded: chart + stats panel */}
        {expanded && (
          <div className="relative mt-3 rounded-lg border border-border bg-card">
            {!isCurrent && !isFutureDay && (
              <div className="absolute right-2 top-2 z-10">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0">
                      <MoreHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() => navigate({ to: "/today/$date", params: { date: stat.day } })}
                    >
                      View Cycle
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            <div className="flex items-stretch">
              <div className="min-w-0 flex-1 p-4">
                <CycleChart day={stat.day} plan={plan} />
              </div>
              <div className="border-l border-border" />
              <CycleStatsPanel stat={stat} targetMinutes={plan?.targetMinutes ?? 0} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
