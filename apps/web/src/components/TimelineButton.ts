import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Popover } from "effect/ui/kit/Popover";
import * as Schema from "effect/Schema";
import { Icon } from "../ui/Icon";
import { Clock, Maximize2 } from "../ui/icons";
import { PopoverContent } from "../ui/Popover";
import { DayRibbon } from "./DayRibbon";

const TimelineButtonMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ClickedDetails: {},
  NavigatedTask: {},
});
export type TimelineButtonMessage = typeof TimelineButtonMessage.Type;

export const TimelineButtonEvents = UiSchema.TaggedEnum({
  /** Opens the full TimelineDialog for today. */
  RequestedOpenDetails: {},
});

const TimelineButtonDef = Html.component({
  name: "TimelineButton",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TimelineButtonMessage,
  events: TimelineButtonEvents,
  restore: () => ({ open: false }),
});

const timelineButtonView = TimelineButtonDef.view((h, { open }) =>
  Popover(h, {
    props: { open, side: "bottom", align: "end", sideOffset: 6 },
    onEmit: {
      RequestedOpen: () => TimelineButtonMessage.RequestedOpen(),
      RequestedClose: () => TimelineButtonMessage.RequestedClose(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.div.class("contents").children(
        popover
          .trigger({
            element: h.button
              .attrs({ type: "button", title: "Adjust today's timeline" })
              .class(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground data-[popup-open]:bg-primary/15 data-[popup-open]:text-foreground",
              ),
          })
          .children(Icon(h, Clock, "size-[14px]"), "Timeline"),
        PopoverContent(h, popover, {
          className: "w-[540px] max-w-[calc(100vw-24px)] p-3.5",
          children: [
            h.div.class("mb-2 flex items-center justify-between").children(
              h.span.class("text-[12.5px] font-semibold text-foreground").children("Today's timeline"),
              h.button
                .attr("type", "button")
                .class(
                  "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
                )
                .on("click", TimelineButtonMessage.ClickedDetails())
                .children("Details", Icon(h, Maximize2, "size-3")),
            ),
            DayRibbon(h, {
              key: h.props.today,
              props: { day: h.props.today, today: h.props.today, showList: false },
              onEmit: { NavigatedTask: () => TimelineButtonMessage.NavigatedTask() },
            }),
          ],
        }),
      ),
  }),
);

/**
 * Header button opening a quick popover for today's interactive timeline,
 * with a "Details" button that expands into the full `TimelineDialog`.
 */
export const TimelineButton = TimelineButtonDef.make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    ClickedDetails: ($) => $.evolve({ open: false }).emit(TimelineButtonEvents.RequestedOpenDetails()),
    NavigatedTask: ($) => $.evolve({ open: false }),
  },
  view: timelineButtonView,
});
