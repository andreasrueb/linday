import * as UiSchema from "@effect/ui/UiSchema";
import * as Component from "@effect/ui/Component";
import * as Html from "@effect/ui/html/Html";
import { Popover } from "@effect/ui-kit/Popover";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { formatBalance, workedTodayMinutes } from "@/lib/balance";
import { GetBalance, GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { readyBalance } from "../model/balance";
import { AppRoute } from "../app/routes";
import { PopoverContent } from "../ui/Popover";

const BalanceChipMessage = UiSchema.TaggedEnum({
  RequestedOpenDetails: {},
  RequestedCloseDetails: {},
});
export type BalanceChipMessage = typeof BalanceChipMessage.Type;

const BalanceChipDef = Html.component({
  name: "BalanceChip",
  props: Schema.Struct({
    today: Schema.String,
    /** Today's target, which today's time so far counts against. */
    targetMinutes: Schema.Number,
    /** Today's part of the running timer, in whole minutes (as the balance counts it), so the chip redraws once a minute. */
    runningMinutes: Schema.Number,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: BalanceChipMessage,
  queries: {
    balance: { query: GetBalance, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
  },
  restore: () => ({ open: false }),
});

const balanceChipView = BalanceChipDef.view((h, { open }) => {
  const { today, targetMinutes, runningMinutes } = h.props;
  const ready = readyBalance(
    AsyncResult.getOrElse(h.queries.balance, () => undefined),
    AsyncResult.getOrElse(h.queries.schedules, () => []),
    AsyncResult.getOrElse(h.queries.timeOff, () => []),
    today,
  );
  if (ready === null) return h.text("");
  const balance = ready.balance.minutes;
  // Today's time as the balance will count it: Everhour's total while connected.
  const todayMinutes = workedTodayMinutes(ready.data, today, runningMinutes * 60_000) - targetMinutes;
  return Popover(h, {
    props: { open, align: "start", sideOffset: 4 },
    onEmit: {
      RequestedOpen: () => BalanceChipMessage.RequestedOpenDetails(),
      RequestedClose: () => BalanceChipMessage.RequestedCloseDetails(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("contents").children(
        popover
          .trigger({
            element: h.button
              .attrs({ type: "button", "aria-label": `Balance ${formatBalance(balance)}` })
              .class(
                "ml-1.5 inline-flex h-[18px] items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.05] px-2 text-[11px] font-medium tabular-nums text-foreground/80 hover:border-primary/50",
              ),
          })
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class(balance < 0 ? "size-1.5 rounded-full bg-short" : "size-1.5 rounded-full bg-over"),
            formatBalance(balance),
          ),
        PopoverContent(h, popover, {
          className: "w-72 p-3 text-[12px]",
          children: [
            h.p.class("mb-1.5 text-[12.5px] font-semibold").children("Balance"),
            h.dl
              .class("grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5")
              .children(
                h.dt.class("text-muted-foreground").children("Through yesterday"),
                h.dd.class("text-right tabular-nums").children(formatBalance(balance)),
                h.dt.class("text-muted-foreground").children("Today so far"),
                h.dd.class("text-right tabular-nums").children(formatBalance(todayMinutes)),
                h.dt.class("text-muted-foreground").children("If you stop now"),
                h.dd.class("text-right font-semibold tabular-nums").children(formatBalance(balance + todayMinutes)),
                h.dt.class("text-muted-foreground").children("When today's hours are done"),
                h.dd.class("text-right tabular-nums").children(formatBalance(balance + Math.max(0, todayMinutes))),
              ),
            h.a
              .attr("href", AppRoute.print(AppRoute.Review()))
              .class("mt-2 inline-block text-primary hover:underline")
              .children("Open in Review"),
          ],
        }),
      ),
  });
});

/**
 * The balance beside today's date. A click answers "can I stop now?": the
 * balance through yesterday, what today adds so far, and where it ends up if
 * work stops now or once today's hours are done. Nothing shows while the
 * balance has no start.
 */
export const BalanceChipNoDeps = BalanceChipDef.make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenDetails: ($) => $.evolve({ open: true }),
    RequestedCloseDetails: ($) => $.evolve({ open: false }),
  },
  view: balanceChipView,
});

export const BalanceChip = BalanceChipNoDeps.pipe(
  Component.provide([GetBalance.layer, GetWorkSchedules.layer, GetTimeOff.layer]),
);
