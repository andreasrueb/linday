import type { TimeOff, WorkSchedule } from "@linday/shared";
import type { BalanceData } from "@/data/Reads";
import { type Balance, balanceOf } from "@/lib/balance";
import { memoLast } from "@/lib/memo";

/**
 * The balance as it stands on `today`, counted from its start up to yesterday,
 * with what it was counted from; `null` while it loads, failed or has no
 * start. Every screen then shows nothing of it. Counted again only when one
 * of its inputs is read anew, not on every render (`memoLast`).
 */
export const readyBalance = memoLast(
  (
    data: BalanceData | undefined,
    versions: ReadonlyArray<WorkSchedule>,
    timeOff: ReadonlyArray<TimeOff>,
    today: string,
  ): { readonly data: BalanceData; readonly balance: Balance } | null => {
    if (data === undefined) return null;
    const balance = balanceOf({ data, versions, timeOff, today });
    return balance === null ? null : { data, balance };
  },
);
