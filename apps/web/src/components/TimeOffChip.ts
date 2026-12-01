import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { Popover } from "@effect/ui-kit/Popover";
import * as Schema from "effect/Schema";
import { formatHours } from "@/lib/schedule";
import { dayOffLabel, sourceNames } from "@/lib/timeOff";
import { cn } from "@/lib/utils";
import { DayOff } from "@/lib/timeOff";
import { Icon } from "../ui/Icon";
import { TreePalm } from "../ui/icons";
import { PopoverContent } from "../ui/Popover";

const CHIP =
  "inline-flex h-[18px] max-w-full items-center gap-1 rounded-full border bg-muted pl-1.5 pr-2 text-[11px] font-medium text-foreground/75";

/** The name of a day's time off with its amount, e.g. "Vacation · half day". */
const ChipText = <M>(h: Html.H<M>, off: DayOff) => [
  Icon(h, TreePalm, "size-[11px] shrink-0"),
  h.span
    .class("truncate")
    .children(off.name, off.detail !== null && h.span.class("text-muted-foreground").children(` · ${off.detail}`)),
];

/** The chip where a click already does something else: text only, the amount in its tooltip (`TimeOffBadge`). */
export const TimeOffBadge = <M>(h: Html.H<M>, off: DayOff, className?: string) =>
  h.span
    .attr("title", `Time off: ${off.amount}, from ${sourceNames(off)}`)
    .class(cn(CHIP, className))
    .children(ChipText(h, off));

const TimeOffChipMessage = UiSchema.TaggedEnum({
  RequestedOpenDetails: {},
  RequestedCloseDetails: {},
});
export type TimeOffChipMessage = typeof TimeOffChipMessage.Type;

const TimeOffChipDef = Html.component({
  name: "TimeOffChip",
  props: Schema.Struct({ off: DayOff, className: Schema.optional(Schema.String) }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TimeOffChipMessage,
  restore: () => ({ open: false }),
});

const timeOffChipView = TimeOffChipDef.view((h, { open }) => {
  const { off, className } = h.props;
  return Popover(h, {
    props: { open, align: "start", sideOffset: 4 },
    onEmit: {
      RequestedOpen: () => TimeOffChipMessage.RequestedOpenDetails(),
      RequestedClose: () => TimeOffChipMessage.RequestedCloseDetails(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("contents").children(
        popover
          .trigger({
            element: h.button
              .attrs({ type: "button", "aria-label": `Time off: ${dayOffLabel(off)}` })
              .class(cn(CHIP, "hover:border-foreground/25 hover:text-foreground", className)),
          })
          .children(ChipText(h, off)),
        PopoverContent(h, popover, {
          className: "w-60 p-3 text-[12px]",
          children: [
            h.p.class("mb-1.5 text-[12.5px] font-semibold").children(off.name),
            h.dl
              .class("grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5")
              .children(
                h.dt.class("text-muted-foreground").children("Amount"),
                h.dd.class("text-right tabular-nums").children(off.amount),
                h.dt.class("text-muted-foreground").children("Hours that day"),
                h.dd
                  .class("text-right tabular-nums")
                  .children(`${formatHours(off.scheduledMinutes - off.offMinutes)} of ${formatHours(off.scheduledMinutes)}`),
                h.dt.class("text-muted-foreground").children("From"),
                h.dd.class("text-right").children(sourceNames(off)),
              ),
          ],
        }),
      ),
  });
});

/**
 * A day's time off as a chip. It is grey on purpose: time off is neither done
 * (green) nor something to act on (amber). A click shows how much is off and
 * where it comes from; linday itself cannot change it.
 */
export const TimeOffChip = TimeOffChipDef.make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenDetails: ($) => $.evolve({ open: true }),
    RequestedCloseDetails: ($) => $.evolve({ open: false }),
  },
  view: timeOffChipView,
});
