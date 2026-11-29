import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChooseEverhourTask, ClearEverhourTask, GetEverhourConnection, GetEverhourLink } from "../io/everhour";
import { EverhourTaskRef } from "@/integrations/everhour/plan";
import { Button } from "../ui/Button";
import { EverhourTaskSearch } from "./EverhourTaskSearch";

export const EverhourTaskPickerMessage = UiSchema.TaggedEnum({
  ClickedChoose: {},
  ClickedDontBook: {},
  ClickedMatchByKey: {},
  PickedTask: { task: EverhourTaskRef },
  CancelledSearch: {},
});
export type EverhourTaskPickerMessage = typeof EverhourTaskPickerMessage.Type;

const EverhourTaskPickerDef = Html.component({
  name: "EverhourTaskPicker",
  props: Schema.Struct({
    taskId: Schema.String,
    /** The task mirrors a Linear issue, so its Everhour task can be matched by the issue key. */
    fromLinear: Schema.Boolean,
  }),
  model: Schema.Struct({ searching: Schema.Boolean }),
  message: EverhourTaskPickerMessage,
  queries: {
    connection: { query: GetEverhourConnection, args: () => ({}) },
    link: { query: GetEverhourLink, args: ({ props }) => ({ taskId: props.taskId }) },
  },
});

const everhourTaskPickerView = EverhourTaskPickerDef.view((h, { searching }) => {
  const connection = h.queries.connection;
  if (!AsyncResult.isSuccess(connection) || Option.isNone(connection.value)) return h.text("");
  const link = Option.getOrNull(AsyncResult.getOrElse(h.queries.link, Option.none));
  const { fromLinear } = h.props;
  const small = "h-7 text-[12px]";
  return h.div.children(
    h.span.class("text-[11px] font-medium uppercase tracking-wider text-muted-foreground").children("Everhour"),
    h.div.class("mt-1 flex flex-col gap-1.5 px-2 text-[12px]").children(
      link === null
        ? h.span
            .class("text-muted-foreground")
            .children(fromLinear ? "Matched by the issue key once the Everhour task exists." : "No Everhour task chosen.")
        : link.everhourTaskName === null
          ? h.span.class("text-muted-foreground").children("Not booked to Everhour.")
          : h.span
              .class("text-foreground")
              .children(
                link.everhourTaskName,
                link.matchedBy === "key" && h.span.class("text-muted-foreground").children(" (by issue key)"),
              ),
      searching
        ? EverhourTaskSearch(h, {
            props: {},
            onEmit: {
              Picked: ({ task }) => EverhourTaskPickerMessage.PickedTask({ task }),
              Cancelled: () => EverhourTaskPickerMessage.CancelledSearch(),
            },
          })
        : h.div.class("flex flex-wrap gap-1.5").children(
            Button(h, { variant: "outline", size: "sm", className: small })
              .on("click", EverhourTaskPickerMessage.ClickedChoose())
              .children(link?.everhourTaskId ? "Change" : "Choose task"),
            link?.matchedBy !== "skipped" &&
              Button(h, { variant: "ghost", size: "sm", className: small })
                .on("click", EverhourTaskPickerMessage.ClickedDontBook())
                .children("Don't book"),
            link !== null &&
              link.matchedBy !== "key" &&
              fromLinear &&
              Button(h, { variant: "ghost", size: "sm", className: small })
                .on("click", EverhourTaskPickerMessage.ClickedMatchByKey())
                .children("Match by key"),
          ),
      link?.everhourTaskId &&
        h.span.class("text-[11px] text-muted-foreground").children("Time already in Everhour stays where it is."),
    ),
  );
});

/**
 * Where the task's time goes in Everhour, shown only while Everhour is
 * connected. A task from Linear finds its Everhour task by the issue key; any
 * task can be pointed at another one, or kept out of Everhour.
 */
const EverhourTaskPickerNoDeps = EverhourTaskPickerDef.make({
  init: () => ({ searching: false }),
  update: {
    ClickedChoose: ($) => $.evolve({ searching: true }),
    ClickedDontBook: ($) => $.evolve({ searching: false }).run(ChooseEverhourTask.make({ taskId: $.props.taskId, task: null })),
    ClickedMatchByKey: ($) => $.run(ClearEverhourTask.make({ taskId: $.props.taskId })),
    PickedTask: ($, { task }) => $.evolve({ searching: false }).run(ChooseEverhourTask.make({ taskId: $.props.taskId, task })),
    CancelledSearch: ($) => $.evolve({ searching: false }),
  },
  view: everhourTaskPickerView,
});

export const EverhourTaskPicker = EverhourTaskPickerNoDeps.pipe(
  Component.provide([GetEverhourConnection.layer, GetEverhourLink.layer, ChooseEverhourTask.layer, ClearEverhourTask.layer]),
);
