import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Schema from "effect/Schema";
import { formatDate } from "@/lib/format";
import { ReadEverhourHistory } from "../io/everhour";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { RefreshCw } from "../ui/icons";

const ReadHistoryButtonMessage = UiSchema.TaggedEnum({
  ClickedRead: {},
  SucceededRead: {},
  FailedRead: {},
});
export type ReadHistoryButtonMessage = typeof ReadHistoryButtonMessage.Type;

const ReadHistoryButtonDef = Html.component({
  name: "ReadHistoryButton",
  props: Schema.Struct({ from: Schema.String, to: Schema.String }),
  model: Schema.Struct({ state: Schema.Literals(["Idle", "Reading", "Failed"]) }),
  message: ReadHistoryButtonMessage,
  restore: () => ({ state: "Idle" as const }),
});

/** Reads Everhour's time and time off of the days `from` to `to`, and says how it went (`ReadHistoryButton`). */
const ReadHistoryButtonNoDeps = ReadHistoryButtonDef.make({
  init: () => ({ state: "Idle" as const }),
  update: {
    ClickedRead: ($) =>
      $.evolve({ state: "Reading" }).run(
        ReadEverhourHistory.make({ from: $.props.from, to: $.props.to }).pipe(
          Command.match({
            onSuccess: () => ReadHistoryButtonMessage.SucceededRead(),
            onFailure: () => ReadHistoryButtonMessage.FailedRead(),
          }),
        ),
      ),
    SucceededRead: ($) => $.evolve({ state: "Idle" }),
    FailedRead: ($) => $.evolve({ state: "Failed" }),
  },
  view: (h, { state }) =>
    h.span.class("inline-flex flex-wrap items-center gap-2").children(
      Button(h, { variant: "outline", size: "sm", className: "h-7 gap-1.5 px-2.5 text-[12px] [&_svg]:size-3" })
        .disabled(state === "Reading")
        .on("click", ReadHistoryButtonMessage.ClickedRead())
        .children(
          Icon(h, RefreshCw, state === "Reading" ? "animate-spin" : ""),
          state === "Reading"
            ? "Reading from Everhour..."
            : h.props.from === h.props.to
              ? "Recheck day in Everhour"
              : `Read ${formatDate(h.props.from)} to ${formatDate(h.props.to)} from Everhour`,
        ),
      state === "Failed" &&
        h.span
          .class("text-[12px] text-destructive")
          .children("Everhour could not be read. Check the connection in Settings and try again."),
    ),
});

export const ReadHistoryButton = ReadHistoryButtonNoDeps.pipe(Component.provide(ReadEverhourHistory.layer));
