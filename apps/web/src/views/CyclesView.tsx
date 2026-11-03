import { useEffect, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CycleRow } from "@/components/cycles/CycleRow";
import { cycleStatsAtom } from "@/atoms/data";
import { useToday } from "@/atoms/today";
import { cyclePhase } from "@/data/time";

export function CyclesView() {
  const today = useToday();
  const result = useAtomValue(cycleStatsAtom);
  const loading = AsyncResult.isInitial(result);
  const stats = AsyncResult.getOrElse(result, () => []);
  const currentRef = useRef<HTMLDivElement>(null);

  // Sort most recent first
  const sorted = [...stats].sort((a, b) =>
    b.cycleId.localeCompare(a.cycleId),
  );

  // Accordion: only one cycle expanded at a time, default to today's
  const todayCycleId = sorted.find((s) => cyclePhase(s.cycleId, today) === "today")?.cycleId ?? null;
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Expand today's cycle once data loads
  useEffect(() => {
    if (!loading && todayCycleId && expandedId === null) {
      setExpandedId(todayCycleId);
    }
  }, [loading, todayCycleId]);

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

  if (AsyncResult.isFailure(result)) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-destructive">
        Cycles could not be loaded.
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
      <div className="border-b px-6 py-2.5">
        <h1 className="text-[13px] font-semibold">Cycles</h1>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="px-6 pt-6 pb-8">
          {sorted.map((stat, i) => {
            const isCurrent = cyclePhase(stat.cycleId, today) === "today";
            return (
              <div
                key={stat.cycleId}
                ref={isCurrent ? currentRef : undefined}
              >
                <CycleRow
                  stat={stat}
                  expanded={expandedId === stat.cycleId}
                  onToggle={() =>
                    setExpandedId((prev) =>
                      prev === stat.cycleId ? null : stat.cycleId,
                    )
                  }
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
