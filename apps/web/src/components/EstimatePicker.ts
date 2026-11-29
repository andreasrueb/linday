import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { Menu } from "@effect/ui-kit/Menu";
import type { WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { estimateOptions } from "@/lib/estimates";
import { formatEstimate } from "@/lib/format";
import { workdayMinutesOn } from "@/lib/schedule";
import { GetWorkSchedules } from "../io/schedule";
import { buttonClass } from "../ui/Button";
import { MenuContent, MenuItem } from "../ui/Menu";

export const EstimatePickerMessage = UiSchema.TaggedEnum({
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedEstimate: { label: Schema.String },
});
export type EstimatePickerMessage = typeof EstimatePickerMessage.Type;

/** `Picked`: the estimate chosen, `null` for none. */
export const EstimatePickerEvents = UiSchema.TaggedEnum({ Picked: { minutes: Schema.NullOr(Schema.Number) } });

const EstimatePickerDef = Html.component({
  name: "EstimatePicker",
  props: Schema.Struct({ value: Schema.NullOr(Schema.Number), today: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: EstimatePickerMessage,
  events: EstimatePickerEvents,
  queries: { schedules: { query: GetWorkSchedules, args: () => ({}) } },
  restore: () => ({ open: false }),
});

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/** How long a working day is today, which "1d" stands for. */
const workdayOf = (schedules: AsyncResult.AsyncResult<ReadonlyArray<WorkSchedule>, never>, today: string) =>
  workdayMinutesOn(AsyncResult.getOrElse(schedules, () => NO_VERSIONS), today);

const estimatePickerView = EstimatePickerDef.view((h, model) => {
  const workdayMinutes = workdayOf(h.queries.schedules, h.props.today);
  const options = estimateOptions(workdayMinutes);
  return Menu(h, {
    props: {
      open: model.open,
      items: options.map((option) => ({ value: option.label, label: option.label })),
      align: "start",
      sideOffset: 4,
    },
    onEmit: {
      RequestedOpen: () => EstimatePickerMessage.RequestedOpenMenu(),
      RequestedClose: () => EstimatePickerMessage.RequestedCloseMenu(),
      Picked: ({ value }) => EstimatePickerMessage.PickedEstimate({ label: value }),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div(
        menu
          .trigger({
            element: h.button.attr("type", "button").class(
              buttonClass({
                variant: "ghost",
                size: "sm",
                className: "h-auto justify-start px-2 py-1.5 font-normal",
              }),
            ),
          })
          .children(formatEstimate(h.props.value, workdayMinutes)),
        MenuContent(h, menu, {
          children: options.map((option) => MenuItem(h, menu, option.label).children(option.label)),
        }),
      ),
  });
});

/**
 * The task page's estimate: the estimate as shown, opening a menu of the
 * estimates, "1d" as long as today's working day.
 */
const EstimatePickerNoDeps = EstimatePickerDef.make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenMenu: ($) => $.evolve({ open: true }),
    RequestedCloseMenu: ($) => $.evolve({ open: false }),
    PickedEstimate: ($, { label }) => {
      const option = estimateOptions(workdayOf($.queries.schedules, $.props.today)).find((o) => o.label === label);
      const closed = $.evolve({ open: false });
      return option === undefined ? closed : closed.emit(EstimatePickerEvents.Picked({ minutes: option.value }));
    },
  },
  view: estimatePickerView,
});

export const EstimatePicker = EstimatePickerNoDeps.pipe(Component.provide(GetWorkSchedules.layer));
