import { useEffect, useRef, useState } from "react";
import { useAtom, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CycleRow } from "@/components/cycles/CycleRow";
import { BalanceView, Segmented } from "@/components/balance/BalanceView";
import { reviewModeAtom } from "@/atoms/ui";
import * as DateTime from "effect/DateTime";
import { runningMsOn } from "@linday/shared";
import { statsAtom } from "@/atoms/data";
import { useNow } from "@/atoms/clock";
import { useToday } from "@/atoms/today";
import { dayPhase } from "@/lib/time";

const localZone = DateTime.zoneMakeLocal();

/** Review: the overtime balance, or the timeline of days. */
export function CyclesView() {
  const [mode, setMode] = useAtom(reviewModeAtom);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-6 py-2">
        <h1 className="text-[13px] font-semibold">Review</h1>
        <Segmented
          label="Review"
          value={mode}
          onChange={setMode}
          options={[
            ["balance", "Balance"],
            ["days", "Days"],
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{mode === "balance" ? <BalanceView /> : <DaysTimeline />}</div>
    </div>
  );
}

/** Every day with plans, time or completions, the newest first, today's opened. */
function DaysTimeline() {
  const today = useToday();
  const result = useAtomValue(statsAtom);
  const loading = AsyncResult.isInitial(result);
  const { days, running } = AsyncResult.getOrElse(result, () => ({ days: [], running: null }));
  const now = useNow(running !== null);
  // The running segment counts on the days it covers.
  const stats = days.map((stat) => ({
    ...stat,
    trackedMs: stat.trackedMs + runningMsOn(running?.runningSinceMs ?? null, stat.day, now, localZone),
  }));
  const currentRef = useRef<HTMLDivElement>(null);

  // Sort most recent first
  const sorted = [...stats].sort((a, b) =>
    b.day.localeCompare(a.day),
  );

  // Accordion: only one cycle expanded at a time, default to today's
  const todayStatDay = sorted.find((s) => dayPhase(s.day, today) === "today")?.day ?? null;
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Expand today's cycle once data loads
  useEffect(() => {
    if (!loading && todayStatDay && expandedId === null) {
      setExpandedId(todayStatDay);
    }
  }, [loading, todayStatDay]);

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
        <p>No days yet. Plan tasks for days on the Week tab.</p>
      </div>
    );
  }

  return (
    <div className="px-6 pt-6 pb-8">
          {sorted.map((stat, i) => {
            const isCurrent = dayPhase(stat.day, today) === "today";
            return (
              <div
                key={stat.day}
                ref={isCurrent ? currentRef : undefined}
              >
                <CycleRow
                  stat={stat}
                  expanded={expandedId === stat.day}
                  onToggle={() =>
                    setExpandedId((prev) =>
                      prev === stat.day ? null : stat.day,
                    )
                  }
                  isFirst={i === 0}
                  isLast={i === sorted.length - 1}
                />
              </div>
            );
          })}
    </div>
  );
}
