import * as Command from "effect/ui/Command";
import * as Router from "effect/ui/Router";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Menu } from "effect/ui/kit/Menu";
import * as Schema from "effect/Schema";
import { AppRoute } from "../app/routes";
import { buttonClass } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { MoreHorizontal } from "../ui/icons";
import { MenuContent, MenuItem } from "../ui/Menu";
import { TimelineDialog } from "./TimelineDialog";

const CycleMenuMessage = UiSchema.TaggedEnum({
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedItem: { value: Schema.String },
  RequestedCloseTimeline: {},
});
export type CycleMenuMessage = typeof CycleMenuMessage.Type;

const CycleMenuDef = Html.component({
  name: "CycleMenu",
  props: Schema.Struct({ day: Schema.String, today: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean, timelineOpen: Schema.Boolean }),
  message: CycleMenuMessage,
  restore: () => ({ open: false, timelineOpen: false }),
});

const cycleMenuView = CycleMenuDef.view((h, { open, timelineOpen }) =>
  h.div.class("contents").children(
    Menu(h, {
      props: {
        open,
        items: [
          { value: "timeline", label: "Edit timeline" },
          { value: "view", label: "View Cycle" },
        ],
        align: "end",
        sideOffset: 4,
      },
      onEmit: {
        RequestedOpen: () => CycleMenuMessage.RequestedOpenMenu(),
        RequestedClose: () => CycleMenuMessage.RequestedCloseMenu(),
        Picked: ({ value }) => CycleMenuMessage.PickedItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div(
          menu
            .trigger({
              element: h.button
                .attr("type", "button")
                .class(buttonClass({ variant: "ghost", size: "sm", className: "h-6 w-6 p-0" })),
            })
            .children(Icon(h, MoreHorizontal, "h-3.5 w-3.5 text-muted-foreground")),
          MenuContent(h, menu, {
            children: [MenuItem(h, menu, "timeline").children("Edit timeline"), MenuItem(h, menu, "view").children("View Cycle")],
          }),
        ),
    }),
    timelineOpen &&
      TimelineDialog(h, {
        key: h.props.day,
        props: { initialDay: h.props.day, today: h.props.today },
        onEmit: { RequestedClose: () => CycleMenuMessage.RequestedCloseTimeline() },
      }),
  ),
);

/** A past day's menu in the review (`CycleRow`'s dropdown): edits its timeline or opens the day's board. */
export const CycleMenu = CycleMenuDef.make({
  init: () => ({ open: false, timelineOpen: false }),
  update: {
    RequestedOpenMenu: ($) => $.evolve({ open: true }),
    RequestedCloseMenu: ($) => $.evolve({ open: false }),
    PickedItem: ($, { value }) =>
      value === "timeline"
        ? $.evolve({ open: false, timelineOpen: true })
        : $.evolve({ open: false }).run(
            Router.push(AppRoute, AppRoute.TodayOn({ params: { date: $.props.day } })).pipe(Command.asNoop),
          ),
    RequestedCloseTimeline: ($) => $.evolve({ timelineOpen: false }),
  },
  view: cycleMenuView,
});
