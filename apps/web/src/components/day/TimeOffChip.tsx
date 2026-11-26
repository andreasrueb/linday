import { TreePalm } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatHours } from "@/lib/schedule";
import { type DayOff, dayOffLabel, sourceNames } from "@/lib/timeOff";
import { cn } from "@/lib/utils";

const CHIP =
  "inline-flex h-[18px] max-w-full items-center gap-1 rounded-full border bg-muted pl-1.5 pr-2 text-[11px] font-medium text-foreground/75";

/** The name of a day's time off with its amount, e.g. "Vacation · half day". */
function ChipText({ off }: { off: DayOff }) {
  return (
    <>
      <TreePalm className="size-[11px] shrink-0" aria-hidden />
      <span className="truncate">
        {off.name}
        {off.detail !== null && <span className="text-muted-foreground"> · {off.detail}</span>}
      </span>
    </>
  );
}

/**
 * A day's time off as a chip. It is grey on purpose: time off is neither
 * done (green) nor something to act on (amber). A click shows how much is off
 * and where it comes from; linday itself cannot change it.
 */
export function TimeOffChip({ off, className }: { off: DayOff; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Time off: ${dayOffLabel(off)}`}
        className={cn(CHIP, "hover:border-foreground/25 hover:text-foreground", className)}
      >
        <ChipText off={off} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-3 text-[12px]">
        <p className="mb-1.5 text-[12.5px] font-semibold">{off.name}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className="text-muted-foreground">Amount</dt>
          <dd className="text-right tabular-nums">{off.amount}</dd>
          <dt className="text-muted-foreground">Hours that day</dt>
          <dd className="text-right tabular-nums">
            {formatHours(off.scheduledMinutes - off.offMinutes)} of {formatHours(off.scheduledMinutes)}
          </dd>
          <dt className="text-muted-foreground">From</dt>
          <dd className="text-right">{sourceNames(off)}</dd>
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/** The same chip where a click already does something else: text only, the amount in its tooltip. */
export function TimeOffBadge({ off, className }: { off: DayOff; className?: string }) {
  return (
    <span title={`Time off: ${off.amount}, from ${sourceNames(off)}`} className={cn(CHIP, className)}>
      <ChipText off={off} />
    </span>
  );
}
