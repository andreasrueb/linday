import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Dialog } from "effect/ui/kit/Dialog";
import * as Schema from "effect/Schema";
import { formatDay } from "@/lib/format";
import { addDays } from "@/lib/time";
import { Button } from "../ui/Button";
import { DialogContent, DialogTitle } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { ChevronLeft, ChevronRight } from "../ui/icons";
import { DayRibbon } from "./DayRibbon";

const TimelineDialogMessage = UiSchema.TaggedEnum({
  ClickedPreviousDay: {},
  ClickedNextDay: {},
  ClickedToday: {},
  RequestedCloseDialog: {},
  NavigatedTask: {},
});
export type TimelineDialogMessage = typeof TimelineDialogMessage.Type;

export const TimelineDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
});

const TimelineDialogDef = Html.component({
  name: "TimelineDialog",
  props: Schema.Struct({
    initialDay: Schema.String,
    today: Schema.String,
  }),
  model: Schema.Struct({
    day: Schema.String,
  }),
  message: TimelineDialogMessage,
  events: TimelineDialogEvents,
});

const timelineDialogView = TimelineDialogDef.view((h, { day }) => {
  const { today } = h.props;
  const isToday = day >= today;
  const arrow = "rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40";

  return Dialog(h, {
    props: { open: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => TimelineDialogMessage.RequestedCloseDialog(),
      Settled: () => undefined,
    },
    view: (dialog) =>
      DialogContent(h, dialog, {
        className: "max-w-2xl gap-0 overflow-visible p-0",
        children: [
          h.div.class("flex items-center gap-1 border-b px-4 py-3 pr-10").children(
            h.button
              .attrs({ type: "button", "aria-label": "Previous day" })
              .class(arrow)
              .on("click", TimelineDialogMessage.ClickedPreviousDay())
              .children(Icon(h, ChevronLeft, "size-4")),
            DialogTitle(h, dialog, "text-[13px] font-semibold").children(
              h.button
                .attr("type", "button")
                .class("rounded px-1.5 py-0.5 hover:bg-accent")
                .on("click", TimelineDialogMessage.ClickedToday())
                .children(formatDay(day, today)),
            ),
            h.button
              .attrs({ type: "button", "aria-label": "Next day" })
              .disabled(isToday)
              .class(arrow)
              .on("click", TimelineDialogMessage.ClickedNextDay())
              .children(Icon(h, ChevronRight, "size-4")),
          ),
          h.div.class("p-4").children(
            DayRibbon(h, {
              key: day,
              props: { day, today, showList: true },
              onEmit: { NavigatedTask: () => TimelineDialogMessage.NavigatedTask() },
            }),
          ),
          h.div
            .class("flex items-center justify-end border-t bg-muted/30 px-4 py-2.5")
            .children(
              Button(h, { size: "sm", className: "h-7 text-[12px]" })
                .on("click", TimelineDialogMessage.RequestedCloseDialog())
                .children("Done"),
            ),
        ],
      }) ?? h.text(""),
  });
});

/**
 * Full day timeline dialog: day navigation, interactive ribbon, and
 * synchronized segment list. Opened from the Quick Timeline popover's
 * "Details" button or a past day's Review menu.
 */
export const TimelineDialog = TimelineDialogDef.make({
  init: ({ props }) => ({ day: props.initialDay }),
  update: {
    ClickedPreviousDay: ($) => $.evolve({ day: (day) => addDays(day, -1) }),
    ClickedNextDay: ($) => $.evolve({ day: (day) => (day < $.props.today ? addDays(day, 1) : day) }),
    ClickedToday: ($) => $.evolve({ day: $.props.today }),
    RequestedCloseDialog: ($) => $.emit(TimelineDialogEvents.RequestedClose()),
    NavigatedTask: ($) => $.emit(TimelineDialogEvents.RequestedClose()),
  },
  view: timelineDialogView,
});
