import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import type { TimeOff } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describeDays, describePortion } from "@/lib/timeOffForm";
import { GetOwnTimeOff } from "../io/schedule";
import { ignoreRefusal, RunCommand } from "../io/tasks";
import { Button } from "../ui/Button";
import { TimeOffForm } from "./TimeOffForm";

const TimeOffCardMessage = UiSchema.TaggedEnum({
  ClickedAdd: {},
  ClickedEdit: { id: Schema.String },
  ClickedDelete: { id: Schema.String },
  FinishedEditing: {},
});
export type TimeOffCardMessage = typeof TimeOffCardMessage.Type;

const TimeOffCardDef = Html.component({
  name: "TimeOffCard",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    /** The entry being edited by id, `"new"` for a new one. */
    editing: Schema.NullOr(Schema.String),
  }),
  message: TimeOffCardMessage,
  queries: { timeOff: { query: GetOwnTimeOff, args: () => ({}) } },
  restore: () => ({ editing: null }),
});

const ghost = (className = "") => ({
  variant: "ghost" as const,
  size: "sm" as const,
  className: `h-7 px-2 text-[12px] ${className}`,
});

/**
 * Time off the user enters, in Settings: a list, latest first, and a form.
 * While Everhour supplies time off (connected, and allowed to read it), it is
 * the source and the form is not offered, as the same day entered in both
 * would count twice; entries made here earlier stay listed, and can be
 * deleted. When Everhour does not let the account read time off, it is
 * entered here as without Everhour.
 */
export const TimeOffCardNoDeps = TimeOffCardDef.make({
  init: () => ({ editing: null }),
  update: {
    ClickedAdd: ($) => $.evolve({ editing: "new" }),
    ClickedEdit: ($, { id }) => $.evolve({ editing: id }),
    ClickedDelete: ($, { id }) => $.run(RunCommand.make({ command: { _tag: "DeleteTimeOff", id } }).pipe(ignoreRefusal)),
    FinishedEditing: ($) => $.evolve({ editing: null }),
  },
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.timeOff)) return h.text("");
    // Everhour supplies time off only while it lets the account read it; otherwise it is entered here.
    const { entries, everhourTimeOff } = h.queries.timeOff.value;
    const { today } = h.props;
    const form = (entry: TimeOff | null) =>
      TimeOffForm(h, {
        key: entry?.sourceId ?? "new",
        props: { entry, day: today },
        onEmit: { Done: () => TimeOffCardMessage.FinishedEditing() },
      });

    return h.section
      .attr("aria-label", "Time off")
      .class("rounded-lg border bg-card p-5")
      .children(
        h.h3.class("text-[13px] font-semibold text-foreground").children("Time off"),
        h.p
          .class("mt-1 text-[12px] text-muted-foreground")
          .children(
            everhourTimeOff
              ? "Time off comes from Everhour: enter vacation, holidays and sick days there, and linday reads them."
              : "Vacation, public holidays, sick days: their hours come off the day, so the balance does not count them as missed. Days already over can be entered too.",
          ),
        everhourTimeOff &&
          entries.length > 0 &&
          h.p
            .class("mt-2 text-[12px] text-muted-foreground")
            .children(
              "The entries below were made here and count in addition to Everhour's time off. Delete one that Everhour has too.",
            ),
        entries.length > 0 &&
          h.ul
            .attr("aria-label", "Entered time off")
            .class("mt-3 divide-y rounded-md border text-[12px]")
            .children(
              entries.map((entry) =>
                h.li
                  .key(entry.sourceId)
                  .class("px-3 py-1.5")
                  .children(
                    model.editing === entry.sourceId && !everhourTimeOff
                      ? form(entry)
                      : h.div.class("flex items-center gap-3").children(
                          h.span.class("min-w-0 flex-1 tabular-nums").children(describeDays(entry)),
                          h.span.class("w-32 shrink-0 truncate").children(entry.kind),
                          h.span
                            .class("w-24 shrink-0 text-right tabular-nums text-muted-foreground")
                            .children(describePortion(entry)),
                          !everhourTimeOff &&
                            Button(h, ghost())
                              .attr("aria-label", `Edit ${entry.kind} on ${describeDays(entry)}`)
                              .on("click", TimeOffCardMessage.ClickedEdit({ id: entry.sourceId }))
                              .children("Edit"),
                          Button(h, ghost("text-muted-foreground"))
                            .attr("aria-label", `Delete ${entry.kind} on ${describeDays(entry)}`)
                            .on("click", TimeOffCardMessage.ClickedDelete({ id: entry.sourceId }))
                            .children("Delete"),
                        ),
                  ),
              ),
            ),
        !everhourTimeOff &&
          (model.editing === "new"
            ? h.div.class("mt-2 rounded-md border px-3 py-2").children(form(null))
            : Button(h, { variant: "outline", size: "sm", className: "mt-3 h-8 text-[12px]" })
                .on("click", TimeOffCardMessage.ClickedAdd())
                .children("Add time off")),
      );
  },
});

export const TimeOffCard = TimeOffCardNoDeps.pipe(Component.provide([GetOwnTimeOff.layer, RunCommand.layer]));
