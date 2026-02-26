import { useEffect, useRef } from "react";
import { isToday, parseISO } from "date-fns";
import { CycleRow } from "@/components/cycles/CycleRow";
import { useCycleStats } from "@/hooks/useCycleStats";

export function CyclesView() {
  const { stats, loading } = useCycleStats();
  const currentRef = useRef<HTMLDivElement>(null);

  // Sort most recent first
  const sorted = [...stats].sort((a, b) =>
    b.cycleId.localeCompare(a.cycleId),
  );

  // Auto-scroll to current day on mount
  useEffect(() => {
    if (!loading && currentRef.current) {
      currentRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, [loading]);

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

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-2.5">
        <h1 className="text-[13px] font-semibold">Cycles</h1>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 py-4">
          {sorted.map((stat, i) => {
            const isCurrent = isToday(parseISO(stat.cycleId));
            return (
              <div
                key={stat.cycleId}
                ref={isCurrent ? currentRef : undefined}
              >
                <CycleRow
                  stat={stat}
                  defaultExpanded={isCurrent}
                  isFirst={i === 0}
                  isLast={i === sorted.length - 1}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
