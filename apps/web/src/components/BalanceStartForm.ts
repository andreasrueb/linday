import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import type * as View from "@effect/ui/View";
import * as Html from "@effect/ui/html/Html";
import { TimeOff, WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import { EARLIEST_DAY, firstKnownDay, formatBalance } from "@/lib/balance";
import {
  BalanceStartDraft,
  BalanceStartMode,
  draftFirstDay,
  startDraftOf,
  startToSave,
  unknownWorkdays,
} from "@/lib/balanceForms";
import { formatDate } from "@/lib/format";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import { RunCommand } from "../io/tasks";
import { BalanceData } from "@/data/Reads";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { AlertTriangle } from "../ui/icons";
import { ReadHistoryButton } from "./ReadHistoryButton";
import { compactFieldClass } from "../ui/Input";

export const BalanceStartFormMessage = UiSchema.TaggedEnum({
  ChoseMode: { mode: BalanceStartMode },
  UpdatedFirstDay: { value: Schema.String },
  UpdatedKnownDay: { value: Schema.String },
  UpdatedBalance: { value: Schema.String },
  UpdatedNote: { value: Schema.String },
  ClickedKnownInstead: { knownDay: Schema.String },
  ClickedSave: {},
  ClickedCancel: {},
  SucceededSave: {},
  FailedSave: {},
});
export type BalanceStartFormMessage = typeof BalanceStartFormMessage.Type;

/** `Saved`: the start was saved. `Cancelled`: Cancel, offered only where the form can be left. */
export const BalanceStartFormEvents = UiSchema.TaggedEnum({ Saved: {}, Cancelled: {} });

const BalanceStartFormDef = Html.component({
  name: "BalanceStartForm",
  props: Schema.Struct({
    data: BalanceData,
    today: Schema.String,
    versions: Schema.Array(WorkSchedule),
    timeOff: Schema.Array(TimeOff),
    /** Whether the form offers Cancel: when it changes a start already saved. */
    cancellable: Schema.Boolean,
  }),
  model: Schema.Struct({ draft: BalanceStartDraft, error: Schema.NullOr(Schema.String), saving: Schema.Boolean }),
  message: BalanceStartFormMessage,
  events: BalanceStartFormEvents,
});

const balanceStartFormView = BalanceStartFormDef.view((h, { draft, error, saving }) => {
  const { data, today, versions, timeOff, cancellable } = h.props;
  const knownFrom = firstKnownDay(data);
  const yesterday = addDays(today, -1);
  // While a date is typed the field is empty or half done: nothing is computed from it until it is a full date.
  const firstDay = draftFirstDay(draft, today);
  // Working days from the start up to the first known one (or yesterday), which would count as not worked.
  const unknown = unknownWorkdays({ firstDay, knownFrom, today, versions, timeOff });

  const option = (
    mode: BalanceStartMode,
    title: string,
    text: string,
    fields?: View.Content<BalanceStartFormMessage, never>,
  ) =>
    h.div
      .key(mode)
      .class(cn("border-b px-3 py-2.5 last:border-b-0", draft.mode === mode && "bg-primary/[0.04]"))
      .children(
        h.label.class("grid cursor-pointer grid-cols-[16px_1fr] gap-2.5").children(
          h.input
            .attrs({ type: "radio", name: "balance-start" })
            .class("mt-0.5 accent-primary")
            .checked(draft.mode === mode)
            .on("change", BalanceStartFormMessage.ChoseMode({ mode })),
          h.span.children(
            h.span.class("block text-[12px] font-semibold text-foreground").children(title),
            h.span.class("block text-[11.5px] text-muted-foreground").children(text),
          ),
        ),
        draft.mode === mode && fields !== undefined && h.div.class("pl-[26px]").children(fields),
      );

  return h.div.class("flex flex-col gap-3").children(
    h.div.class("rounded-md border bg-card").children(
      option(
        "firstDay",
        "I started working there on a day",
        "Starts at 0 on your first day. Best when you joined recently and all your time since is known.",
        h.span.class("mt-2 flex items-center gap-2 text-[12px]").children(
          h.span.class("text-muted-foreground").children("First day"),
          h.input
            .attrs({ type: "date", "aria-label": "First day", min: EARLIEST_DAY, max: today })
            .class(compactFieldClass())
            .value(draft.firstDay)
            .on("input", ({ value }) => BalanceStartFormMessage.UpdatedFirstDay({ value })),
        ),
      ),
      option(
        "known",
        "I know my balance on a day",
        "From your last statement (payslip, HR, year-end report). Counting goes on from the next day.",
        h.span.class("mt-2 flex flex-wrap items-center gap-2 text-[12px]").children(
          h.span.class("text-muted-foreground").children("At the end of"),
          h.input
            .attrs({ type: "date", "aria-label": "Day of the known balance", min: EARLIEST_DAY, max: yesterday })
            .class(compactFieldClass())
            .value(draft.knownDay)
            .on("input", ({ value }) => BalanceStartFormMessage.UpdatedKnownDay({ value })),
          h.span.class("text-muted-foreground").children("it was"),
          h.input
            .attrs({ "aria-label": "Known balance", placeholder: "+18h 30m" })
            .class(compactFieldClass("w-24"))
            .value(draft.balanceText)
            .on("input", ({ value }) => BalanceStartFormMessage.UpdatedBalance({ value })),
          h.input
            .attrs({ "aria-label": "Where the balance comes from", placeholder: "From (optional), e.g. HR statement" })
            .class(compactFieldClass("min-w-48 flex-1"))
            .value(draft.note)
            .on("input", ({ value }) => BalanceStartFormMessage.UpdatedNote({ value })),
        ),
      ),
      option("today", "Start fresh today", "Starts at 0 today and leaves the past to HR."),
    ),

    unknown.days > 0 &&
      h.div
        .attr("role", "alert")
        .class("flex gap-2.5 rounded-md border border-short/30 bg-short/[0.06] px-3 py-2.5 text-[12px]")
        .children(
          Icon(h, AlertTriangle, "mt-0.5 size-3.5 shrink-0 text-short"),
          h.div.class("flex flex-col gap-1.5").children(
            h.p.children(
              knownFrom === null
                ? "Linday knows no time of yours yet."
                : ["Linday knows your time from ", h.b.children(formatDate(knownFrom)), "."],
              " ",
              "The ",
              String(unknown.days),
              " working ",
              unknown.days === 1 ? "day" : "days",
              " before would count as",
              " ",
              h.b.class("tabular-nums").children(formatBalance(-unknown.minutes), " short"),
              ".",
            ),
            h.div.class("flex flex-wrap items-center gap-2").children(
              data.everhour &&
                firstDay !== null &&
                firstDay <= yesterday &&
                ReadHistoryButton(h, { key: `${firstDay}:${yesterday}`, props: { from: firstDay, to: yesterday } }),
              knownFrom !== null &&
                h.button
                  .attr("type", "button")
                  .class("text-[12px] text-primary hover:underline")
                  .on("click", BalanceStartFormMessage.ClickedKnownInstead({ knownDay: addDays(knownFrom, -1) }))
                  .children(`Enter your balance on ${formatDate(addDays(knownFrom, -1))} instead`),
            ),
          ),
        ),

    error !== null && h.p.attr("role", "alert").class("text-[12px] text-destructive").children(error),
    h.div.class("flex justify-end gap-2").children(
      cancellable &&
        Button(h, { variant: "ghost", size: "sm", className: "h-8 text-[12px]" })
          .on("click", BalanceStartFormMessage.ClickedCancel())
          .children("Cancel"),
      Button(h, { size: "sm", className: "h-8 text-[12px]" })
        .disabled(saving)
        .on("click", BalanceStartFormMessage.ClickedSave())
        .children(data.start === null ? "Start balance" : "Save start"),
    ),
  );
});

/**
 * Where the balance starts, in one of three ways: at 0 on a first day, at a
 * balance known on a day, or at 0 today. It warns when the start lies before
 * the time linday knows, since those days would count as not worked, and
 * offers to read them from Everhour or to start later. A change answers the
 * last problem; saving checks again.
 */
export const BalanceStartFormNoDeps = BalanceStartFormDef.make({
  init: ($) => ({
    draft: startDraftOf($.props.data.start, $.props.today, firstKnownDay($.props.data)),
    error: null,
    saving: false,
  }),
  update: {
    ChoseMode: ($, { mode }) => $.evolve({ draft: (draft) => ({ ...draft, mode }), error: null }),
    UpdatedFirstDay: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, firstDay: value }), error: null }),
    UpdatedKnownDay: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, knownDay: value }), error: null }),
    UpdatedBalance: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, balanceText: value }), error: null }),
    UpdatedNote: ($, { value }) => $.evolve({ draft: (draft) => ({ ...draft, note: value }), error: null }),
    ClickedKnownInstead: ($, { knownDay }) =>
      $.evolve({ draft: (draft) => ({ ...draft, mode: "known" as const, knownDay }), error: null }),
    ClickedSave: ($) => {
      const result = startToSave($.model.draft, $.props.today);
      if (result._tag === "Invalid") return $.evolve({ error: result.message });
      return $.evolve({ error: null, saving: true }).run(
        RunCommand.make({ command: { _tag: "SetBalanceStart", start: result.value } }).pipe(
          Command.match({
            onSuccess: () => BalanceStartFormMessage.SucceededSave(),
            onFailure: () => BalanceStartFormMessage.FailedSave(),
          }),
        ),
      );
    },
    ClickedCancel: ($) => $.emit(BalanceStartFormEvents.Cancelled()),
    SucceededSave: ($) => $.evolve({ saving: false }).emit(BalanceStartFormEvents.Saved()),
    FailedSave: ($) => $.evolve({ saving: false, error: "The start could not be saved." }),
  },
  view: balanceStartFormView,
});

export const BalanceStartForm = BalanceStartFormNoDeps.pipe(Component.provide(RunCommand.layer));
