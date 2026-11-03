import { ProgressRing } from "./ProgressRing";
import { formatMs } from "@/lib/format";
import type { DayStat } from "@/data/Reads";

interface CycleStatsPanelProps {
  stat: DayStat;
}

const TARGET_MS = 8 * 3_600_000; // 8h workday

export function CycleStatsPanel({ stat }: CycleStatsPanelProps) {
  const donePct = stat.plannedTasks > 0 ? Math.round((stat.completedTasks / stat.plannedTasks) * 100) : 0;
  const capacityPct = Math.round((stat.trackedMs / TARGET_MS) * 100);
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
      <div className="flex items-center gap-2.5">
        <ProgressRing value={Math.min(capacityPct, 100)} size={14} strokeWidth={2} variant="default" />
        <span className="text-[12px] text-muted-foreground">Tracked {formatMs(stat.trackedMs)}</span>
        <span className="ml-auto text-[12px] font-medium tabular-nums text-foreground">{capacityPct}%</span>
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
