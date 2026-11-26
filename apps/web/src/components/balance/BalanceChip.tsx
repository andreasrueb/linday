import { Link } from "@tanstack/react-router";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useBalance, useWorkedToday } from "@/atoms/balance";
import type { BalanceData } from "@/data/Reads";
import { formatBalance } from "@/lib/balance";

/**
 * The balance beside today's date. A click answers "can I stop now?": the
 * balance through yesterday, what today adds so far, and where it ends up if
 * work stops now or once today's hours are done. Nothing shows while the
 * balance has no start.
 */
export function BalanceChip({ targetMinutes }: { targetMinutes: number }) {
  const state = useBalance();
  if (state._tag !== "Ready") return null;
  return <Chip data={state.data} balance={state.balance.minutes} targetMinutes={targetMinutes} />;
}

function Chip({ data, balance, targetMinutes }: { data: BalanceData; balance: number; targetMinutes: number }) {
  // Today's time as the balance will count it: Everhour's total while connected.
  const today = useWorkedToday(data) - targetMinutes;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Balance ${formatBalance(balance)}`}
        className="ml-1.5 inline-flex h-[18px] items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.05] px-2 text-[11px] font-medium tabular-nums text-foreground/80 hover:border-primary/50"
      >
        <span aria-hidden className={balance < 0 ? "size-1.5 rounded-full bg-short" : "size-1.5 rounded-full bg-over"} />
        {formatBalance(balance)}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 text-[12px]">
        <p className="mb-1.5 text-[12.5px] font-semibold">Balance</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
          <dt className="text-muted-foreground">Through yesterday</dt>
          <dd className="text-right tabular-nums">{formatBalance(balance)}</dd>
          <dt className="text-muted-foreground">Today so far</dt>
          <dd className="text-right tabular-nums">{formatBalance(today)}</dd>
          <dt className="text-muted-foreground">If you stop now</dt>
          <dd className="text-right font-semibold tabular-nums">{formatBalance(balance + today)}</dd>
          <dt className="text-muted-foreground">When today's hours are done</dt>
          <dd className="text-right tabular-nums">{formatBalance(balance + Math.max(0, today))}</dd>
        </dl>
        <Link to="/cycles" className="mt-2 inline-block text-primary hover:underline">
          Open in Review
        </Link>
      </PopoverContent>
    </Popover>
  );
}
