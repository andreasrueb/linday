import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import type { CycleStat } from "@/lib/types";
import { formatDuration } from "@/lib/format";

interface CycleChartProps {
  stat: CycleStat;
}

export function CycleChart({ stat }: CycleChartProps) {
  const estimatedSeconds = stat.totalEstimateMinutes * 60;
  const trackedSeconds = stat.totalTrackedSeconds;

  // Nothing meaningful to chart
  if (estimatedSeconds === 0 && trackedSeconds === 0) {
    return (
      <p className="py-4 text-center text-xs text-muted-foreground">
        No time data yet
      </p>
    );
  }

  const data = [
    {
      name: "Time",
      Estimated: estimatedSeconds,
      Tracked: trackedSeconds,
    },
  ];

  return (
    <div className="h-24 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
          barCategoryGap="20%"
        >
          <CartesianGrid
            horizontal={false}
            strokeDasharray="3 3"
            className="stroke-border"
          />
          <XAxis
            type="number"
            tickFormatter={(v: number) => formatDuration(v)}
            tick={{ fontSize: 11 }}
            className="text-muted-foreground"
          />
          <YAxis type="category" dataKey="name" hide />
          <Tooltip
            formatter={(value, name) => [
              formatDuration(Number(value ?? 0)),
              String(name),
            ]}
            contentStyle={{
              fontSize: 12,
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--popover)",
              color: "var(--popover-foreground)",
            }}
          />
          <Bar
            dataKey="Estimated"
            fill="hsl(var(--muted-foreground) / 0.3)"
            radius={[4, 4, 4, 4]}
            barSize={16}
          />
          <Bar
            dataKey="Tracked"
            fill="hsl(var(--primary))"
            radius={[4, 4, 4, 4]}
            barSize={16}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
