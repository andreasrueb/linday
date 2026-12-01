import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { Popover } from "@effect/ui-kit/Popover";
import * as Schema from "effect/Schema";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Trash2 } from "../ui/icons";
import { PopoverContent } from "../ui/Popover";

const DeleteEntryButtonMessage = UiSchema.TaggedEnum({
  RequestedOpenQuestion: {},
  RequestedCloseQuestion: {},
  ClickedCancel: {},
  ClickedDelete: {},
});
export type DeleteEntryButtonMessage = typeof DeleteEntryButtonMessage.Type;

/** `Confirmed`: "Delete" was pressed in the question. */
const DeleteEntryButtonEvents = UiSchema.TaggedEnum({ Confirmed: {} });

/**
 * A time entry's bin, which asks "Delete this time entry?" in a popover
 * above it before it emits `Confirmed`. Its own small component, so the list
 * that draws one per entry stays light for the compiler.
 */
export const DeleteEntryButton = Html.component({
  name: "DeleteEntryButton",
  props: Schema.Struct({}),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: DeleteEntryButtonMessage,
  events: DeleteEntryButtonEvents,
  restore: () => ({ open: false }),
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenQuestion: ($) => $.evolve({ open: true }),
    RequestedCloseQuestion: ($) => $.evolve({ open: false }),
    ClickedCancel: ($) => $.evolve({ open: false }),
    ClickedDelete: ($) => $.evolve({ open: false }).emit(DeleteEntryButtonEvents.Confirmed()),
  },
  view: (h, { open }) =>
    Popover(h, {
      props: { open, side: "top", align: "end", sideOffset: 4 },
      onEmit: {
        RequestedOpen: () => DeleteEntryButtonMessage.RequestedOpenQuestion(),
        RequestedClose: () => DeleteEntryButtonMessage.RequestedCloseQuestion(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.span.class("contents").children(
          popover
            .trigger({
              element: Button(h, {
                variant: "ghost",
                size: "sm",
                className: "h-5 w-5 p-0 text-muted-foreground hover:text-destructive",
              }).attr("aria-label", "Delete entry"),
            })
            .children(Icon(h, Trash2, "h-3 w-3")),
          PopoverContent(h, popover, {
            // Sized to its text: with "w-auto" the kit's positioner would wrap it.
            className: "w-max p-3",
            children: [
              h.p.class("mb-2 text-xs").children("Delete this time entry?"),
              h.div
                .class("flex justify-end gap-1.5")
                .children(
                  Button(h, { variant: "ghost", size: "sm", className: "h-6 px-2 text-xs" })
                    .on("click", DeleteEntryButtonMessage.ClickedCancel())
                    .children("Cancel"),
                  Button(h, { variant: "destructive", size: "sm", className: "h-6 px-2 text-xs" })
                    .on("click", DeleteEntryButtonMessage.ClickedDelete())
                    .children("Delete"),
                ),
            ],
          }),
        ),
    }),
});
