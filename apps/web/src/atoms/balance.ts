import { useMemo } from "react";
import { useAtomValue } from "@effect/atom-react";
import { runningMsOn } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Balance, balanceOf, workedTodayMinutes } from "@/lib/balance";
import type { BalanceData } from "@/data/Reads";
import { useNow } from "./clock";
import { balanceAtom, runningTimerAtom } from "./data";
import { useTimeOff, useWorkSchedules } from "./schedule";
import { useToday } from "./today";

export type BalanceState =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed" }
  /** No start saved: nothing is counted. */
  | { readonly _tag: "Unset"; readonly data: BalanceData }
  | { readonly _tag: "Ready"; readonly data: BalanceData; readonly balance: Balance };

/** The balance as it stands today, counted from its start up to yesterday. */
export function useBalance(): BalanceState {
  const result = useAtomValue(balanceAtom);
  const versions = useWorkSchedules();
  const timeOff = useTimeOff();
  const today = useToday();
  return useMemo((): BalanceState => {
    if (AsyncResult.isInitial(result)) return { _tag: "Loading" };
    if (AsyncResult.isFailure(result)) return { _tag: "Failed" };
    const data = result.value;
    const balance = balanceOf({ data, versions, timeOff, today });
    return balance === null ? { _tag: "Unset", data } : { _tag: "Ready", data, balance };
  }, [result, versions, timeOff, today]);
}

const localZone = DateTime.zoneMakeLocal();

/** Minutes worked today so far, counted as the balance counts a day, the running timer included. */
export function useWorkedToday(data: BalanceData): number {
  const today = useToday();
  const running = AsyncResult.getOrElse(useAtomValue(runningTimerAtom), () => null);
  const now = useNow(running !== null);
  return workedTodayMinutes(data, today, runningMsOn(running?.runningSinceMs ?? null, today, now, localZone));
}
