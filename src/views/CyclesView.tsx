import { isToday, parseISO } from "date-fns";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CycleRow } from "@/components/cycles/CycleRow";
import { useCycleStats } from "@/hooks/useCycleStats";

export function CyclesView() {
  const { stats, loading } = useCycleStats();

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (stats.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
        <p>No cycles yet. Assign todos to days in the Planning view.</p>
      </div>
    );
  }

  // Sort most recent first
  const sorted = [...stats].sort(
    (a, b) => b.cycleId.localeCompare(a.cycleId),
  );

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-2.5">
        <h1 className="text-[13px] font-semibold">Cycles</h1>
      </div>
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-2xl space-y-2 p-4">
          {sorted.map((stat) => (
            <CycleRow
              key={stat.cycleId}
              stat={stat}
              isExpanded={isToday(parseISO(stat.cycleId))}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
