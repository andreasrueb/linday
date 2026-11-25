import { useAtomValue } from "@effect/atom-react";
import { isInterval, pausedMs, type Span } from "@linday/shared";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ProgressRing } from "./ProgressRing";
import { dayChartAtom } from "@/atoms/data";
import { formatMinutes, formatMs, localDayOf } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import type { DayStat } from "@/data/Reads";

interface CycleStatsPanelProps {
  stat: DayStat;
  /** The hours to work on the day by the schedule; 0 on a day without hours. */
  targetMinutes: number;
}

export function CycleStatsPanel({ stat, targetMinutes }: CycleStatsPanelProps) {
  // Breaks are not recorded: they are the gaps between the day's tracked work.
  const chart = useAtomValue(dayChartAtom(stat.day));
  const work: Span[] = [];
  if (AsyncResult.isSuccess(chart)) {
    for (const entry of chart.value.entries) {
      if (isInterval(entry)) work.push({ startedAtMs: entry.startedAtMs, endedAtMs: entry.endedAtMs });
    }
    // A timer running on this day ended the pause before it; how long it has run does not matter.
    const since = chart.value.running?.runningSinceMs ?? null;
    if (since !== null && localDayOf(since) === stat.day) work.push({ startedAtMs: since, endedAtMs: since });
  }
  const breakTakenMs = pausedMs(work);
  const donePct = stat.plannedTasks > 0 ? Math.round((stat.completedTasks / stat.plannedTasks) * 100) : 0;
  const capacityPct = targetMinutes === 0 ? null : Math.round((stat.trackedMs / (targetMinutes * 60_000)) * 100);
  const scopeLabel =
    stat.plannedMinutes > 0
      ? `${formatMs(stat.plannedMinutes * 60_000)} (${stat.plannedTasks} tasks)`
      : `\u2014 (${stat.plannedTasks} tasks)`;

  return (
    <div className="flex w-[200px] shrink-0 flex-col justify-center gap-3.5 px-5">
      <StatRow color="bg-muted-foreground/40" label="Planned" value={scopeLabel} />
      <StatRow color="bg-amber-400" label="Worked on" value={`${stat.workedTasks}`} />
      <StatRow
        color="bg-green-500"
        label="Completed"
        value={stat.completedTasks > 0 && stat.plannedTasks > 0 ? `${stat.completedTasks} \u00b7 ${donePct}%` : `${stat.completedTasks}`}
      />
      <StatRow
        color="bg-muted-foreground/20"
        label="Hours"
        value={targetMinutes === 0 ? "None" : formatHours(targetMinutes)}
      />
      {breakTakenMs >= 60_000 && (
        <StatRow color="bg-sky-300" label="Breaks" value={formatMinutes(Math.floor(breakTakenMs / 1000))} />
      )}
      <div className="flex items-center gap-2.5">
        {/* A day without hours has nothing to fill. */}
        {capacityPct !== null && (
          <ProgressRing value={Math.min(capacityPct, 100)} size={14} strokeWidth={2} variant="default" />
        )}
        <span className="text-[12px] text-muted-foreground">Tracked {formatMs(stat.trackedMs)}</span>
        {capacityPct !== null && (
          <span className="ml-auto text-[12px] font-medium tabular-nums text-foreground">{capacityPct}%</span>
        )}
      </div>
    </div>
  );
}

function StatRow({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={`h-2.5 w-2.5 shrink-0 rounded-sm ${color}`} />
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <span className="ml-auto text-[12px] font-medium tabular-nums text-foreground">
        {value}
      </span>
    </div>
  );
}
