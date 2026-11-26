import { useId, useState } from "react";
import { ParentSize } from "@visx/responsive";
import type { BalanceDay } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import { formatBalance } from "@/lib/balance";
import { formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";

const HEIGHT = 170;
const MARGIN = { top: 8, right: 8, bottom: 30, left: 44 };

/** A step of whole hours that gives about four grid lines. */
const stepOf = (spanHours: number) => [1, 2, 5, 10, 20, 50, 100, 200, 500].find((step) => spanHours / step <= 5) ?? 1000;

const month = (day: string) => DateTime.formatUtc(DateTime.makeUnsafe(`${day}T12:00:00Z`), { locale: "en-US", month: "short" });

/**
 * The balance at the end of each day as a line, indigo above zero and orange
 * below, with the days that had time off marked under it. Hovering a day
 * shows its balance and what the day added.
 */
export function BalanceChart({ days, today }: { days: ReadonlyArray<BalanceDay>; today: string }) {
  if (days.length < 2) {
    return (
      <div className="flex h-[170px] items-center justify-center text-[11px] text-muted-foreground">
        The line starts once two days are counted.
      </div>
    );
  }
  return <ParentSize debounceTime={10}>{({ width }) => <Chart width={width} days={days} today={today} />}</ParentSize>;
}

function Chart({ width, days, today }: { width: number; days: ReadonlyArray<BalanceDay>; today: string }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  if (width < 80) return null;

  const hours = days.map((day) => day.balanceMinutes / 60);
  const step = stepOf(Math.max(...hours, 1) - Math.min(...hours, -1));
  const yMax = Math.ceil(Math.max(...hours, 1) / step) * step;
  const yMin = Math.floor(Math.min(...hours, -1) / step) * step;
  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (index: number) => MARGIN.left + (index / (days.length - 1)) * innerWidth;
  const y = (value: number) => MARGIN.top + ((yMax - value) / (yMax - yMin)) * innerHeight;
  const zero = y(0);

  const points = days.map((day, index) => `${x(index).toFixed(1)},${y(day.balanceMinutes / 60).toFixed(1)}`).join(" L");
  const line = `M${points}`;
  const area = `M${x(0)},${zero} L${points} L${x(days.length - 1)},${zero} Z`;
  const ticks: number[] = [];
  for (let value = yMin; value <= yMax; value += step) ticks.push(value);
  const monthStarts = days.flatMap((day, index) => (day.day.endsWith("-01") ? [index] : []));
  const barWidth = Math.max(1.5, Math.min(6, innerWidth / days.length - 0.5));
  const hovered = hover === null ? null : days[hover]!;

  return (
    <div className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Balance from ${days[0]!.day} to ${days.at(-1)!.day}, now ${formatBalance(days.at(-1)!.balanceMinutes)}`}
        onMouseMove={(event) => {
          const left = event.currentTarget.getBoundingClientRect().left;
          const index = Math.round(((event.clientX - left - MARGIN.left) / innerWidth) * (days.length - 1));
          setHover(Math.max(0, Math.min(days.length - 1, index)));
        }}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={`${id}-over`}>
            <rect x={0} y={0} width={width} height={zero} />
          </clipPath>
          <clipPath id={`${id}-short`}>
            <rect x={0} y={zero} width={width} height={HEIGHT} />
          </clipPath>
          <pattern id={`${id}-hatch`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={1} height={5} fill="rgb(27 27 27 / 0.3)" />
          </pattern>
        </defs>
        {ticks.map((value) => (
          <g key={value}>
            <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(value)} y2={y(value)} stroke={value === 0 ? "#BDBDBD" : "#F0F0F0"} />
            <text x={MARGIN.left - 6} y={y(value) + 3} textAnchor="end" fontSize={10} fill="#8A8A8A">
              {value === 0 ? "0h" : `${value > 0 ? "+" : "−"}${Math.abs(value)}h`}
            </text>
          </g>
        ))}
        {days.map((day, index) =>
          day.offMinutes > 0 ? (
            <rect key={day.day} x={x(index) - barWidth / 2} y={HEIGHT - MARGIN.bottom + 6} width={barWidth} height={6} fill={`url(#${id}-hatch)`} />
          ) : null,
        )}
        {monthStarts.map((index) => (
          <text key={index} x={x(index)} y={HEIGHT - 4} textAnchor="middle" fontSize={10} fill="#8A8A8A">
            {month(days[index]!.day)}
          </text>
        ))}
        <path d={area} fill="var(--color-over)" fillOpacity={0.1} clipPath={`url(#${id}-over)`} />
        <path d={area} fill="var(--color-short)" fillOpacity={0.12} clipPath={`url(#${id}-short)`} />
        <path d={line} fill="none" stroke="var(--color-over)" strokeWidth={2} strokeLinejoin="round" clipPath={`url(#${id}-over)`} />
        <path d={line} fill="none" stroke="var(--color-short)" strokeWidth={2} strokeLinejoin="round" clipPath={`url(#${id}-short)`} />
        {hover !== null && hovered !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={MARGIN.top} y2={HEIGHT - MARGIN.bottom} stroke="#9A9A9A" strokeDasharray="2 2" />
            <circle cx={x(hover)} cy={y(hovered.balanceMinutes / 60)} r={4} fill="var(--color-foreground)" stroke="#fff" strokeWidth={2} />
          </g>
        )}
        <rect x={MARGIN.left} y={0} width={innerWidth} height={HEIGHT} fill="transparent" />
      </svg>
      {hover !== null && hovered !== null && (
        <div
          className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border bg-popover px-2 py-1.5 text-[11px] shadow-md"
          style={{
            left: Math.min(Math.max(x(hover) - 90, 0), width - 200),
            top: Math.max(y(hovered.balanceMinutes / 60) - 74, -8),
          }}
        >
          <p className="font-semibold">{formatDay(hovered.day, today)}</p>
          <p className="tabular-nums">
            Balance <b>{formatBalance(hovered.balanceMinutes)}</b> · that day {formatBalance(hovered.workedMinutes - hovered.targetMinutes)}
            {hovered.correctionMinutes !== 0 && ` · correction ${formatBalance(hovered.correctionMinutes)}`}
          </p>
          <p className="tabular-nums text-muted-foreground">
            {formatHours(hovered.workedMinutes)} worked of {formatHours(hovered.targetMinutes)}
            {hovered.offMinutes > 0 && ` · ${formatHours(hovered.offMinutes)} off`}
          </p>
        </div>
      )}
    </div>
  );
}
