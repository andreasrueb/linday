import { useToday } from "@/atoms/today";
import { cyclePhase } from "@/data/time";
import { ProgressRing } from "./ProgressRing";
import { formatDuration } from "@/lib/format";
import type { CycleStat } from "@/lib/types";

interface CycleStatsPanelProps {
  stat: CycleStat;
}

const TARGET_SECONDS = 8 * 3600; // 8h workday

export function CycleStatsPanel({ stat }: CycleStatsPanelProps) {
  const inProgressPct =
    stat.totalItems > 0
      ? Math.round((stat.inProgressItems / stat.totalItems) * 100)
      : 0;
  const donePct =
    stat.totalItems > 0
      ? Math.round((stat.completedItems / stat.totalItems) * 100)
      : 0;
  const capacityPct = Math.round(
    (stat.totalTrackedSeconds / TARGET_SECONDS) * 100,
  );

  const scopeLabel =
    stat.totalEstimateMinutes > 0
      ? `${formatDuration(stat.totalEstimateMinutes * 60)} (${stat.totalItems} tasks)`
      : `\u2014 (${stat.totalItems} tasks)`;

  const completedLabel = (() => {
    const countPart =
      stat.completedItems > 0
        ? `${stat.completedItems} \u00b7 ${donePct}%`
        : `0`;
    if (stat.completedEstimateMinutes > 0) {
      return `${countPart} (${formatDuration(stat.completedEstimateMinutes * 60)})`;
    }
    return countPart;
  })();

  const today = useToday();
  const isPastCycle = cyclePhase(stat.cycleId, today) === "past";

  return (
    <div className="flex w-[200px] shrink-0 flex-col justify-center gap-3.5 px-5">
      {/* Scope */}
      <StatRow
        color="bg-muted-foreground/40"
        label="Scope"
        value={scopeLabel}
      />

      {/* In Progress */}
      <StatRow
        color="bg-amber-400"
        label="Started"
        value={
          stat.inProgressItems > 0
            ? `${stat.inProgressItems} \u00b7 ${inProgressPct}%`
            : `0`
        }
      />

      {/* Done */}
      <StatRow
        color="bg-green-500"
        label="Completed"
        value={completedLabel}
      />

      {/* Carried Over (past cycles only) */}
      {isPastCycle && stat.todoItems > 0 && (
        <StatRow
          color="bg-red-400"
          label="Carried Over"
          value={`${stat.todoItems}`}
        />
      )}

      {/* Capacity */}
      <div className="flex items-center gap-2.5">
        <ProgressRing
          value={capacityPct}
          size={14}
          strokeWidth={2}
          variant={capacityPct >= 100 ? "complete" : "current"}
        />
        <span className="text-[12px] text-muted-foreground">Capacity</span>
        <span className="ml-auto text-[12px] font-medium tabular-nums text-foreground">
          {capacityPct}%
        </span>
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
