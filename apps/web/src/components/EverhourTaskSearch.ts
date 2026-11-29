import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as Schema from "effect/Schema";
import { SearchEverhourTasks } from "../io/everhour";
import { EverhourTaskRef } from "@/integrations/everhour/plan";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

const SearchStep = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Searching", {}),
  Schema.TaggedStruct("Found", { tasks: Schema.Array(EverhourTaskRef) }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]);

export const EverhourTaskSearchMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  SubmittedSearch: {},
  SucceededSearch: { tasks: Schema.Array(EverhourTaskRef) },
  FailedSearch: { message: Schema.String },
  ClickedTask: { task: EverhourTaskRef },
  ClickedCancel: {},
});
export type EverhourTaskSearchMessage = typeof EverhourTaskSearchMessage.Type;

/** `Picked`: the Everhour task chosen. `Cancelled`: "Cancel". */
export const EverhourTaskSearchEvents = UiSchema.TaggedEnum({
  Picked: { task: EverhourTaskRef },
  Cancelled: {},
});

const SearchField = Html.ref("EverhourTaskSearch", "input");

const EverhourTaskSearchDef = Html.component({
  name: "EverhourTaskSearch",
  props: Schema.Struct({}),
  model: Schema.Struct({ query: Schema.String, step: SearchStep }),
  message: EverhourTaskSearchMessage,
  events: EverhourTaskSearchEvents,
  restore: (model) => ({ ...model, step: model.step._tag === "Searching" ? { _tag: "Idle" as const } : model.step }),
});

const everhourTaskSearchView = EverhourTaskSearchDef.view((h, { query, step }) =>
  h.div.class("flex flex-col gap-1.5").children(
    h.form
      .class("flex gap-1.5")
      .on("submit", EverhourTaskSearchMessage.SubmittedSearch())
      .children(
        Input(h, { className: "h-7 text-[12px]" })
          .ref(SearchField)
          .attrs({ "aria-label": "Search Everhour tasks", placeholder: "Task name or key..." })
          .value(query)
          .on("input", ({ value }) => EverhourTaskSearchMessage.UpdatedQuery({ query: value })),
        Button(h, { size: "sm", className: "h-7 text-[12px]" })
          .attr("type", "submit")
          .disabled(query.trim() === "" || step._tag === "Searching")
          .children("Search"),
      ),
    step._tag === "Failed" && h.p.attr("role", "alert").class("text-destructive").children(step.message),
    step._tag === "Found" &&
      (step.tasks.length === 0
        ? h.p.class("text-muted-foreground").children("No Everhour task found.")
        : h.ul.class("max-h-56 overflow-y-auto rounded border").children(
            step.tasks.map((task) =>
              h.li.key(task.id).children(
                h.button
                  .attr("type", "button")
                  .class("w-full border-b border-border/50 px-2 py-1.5 text-left last:border-b-0 hover:bg-accent/40")
                  .on("click", EverhourTaskSearchMessage.ClickedTask({ task }))
                  .children(task.name, !task.open && h.span.class("text-muted-foreground").children(" (closed)")),
              ),
            ),
          )),
    h.div.children(
      Button(h, { variant: "ghost", size: "sm", className: "h-7 text-[12px] text-muted-foreground" })
        .on("click", EverhourTaskSearchMessage.ClickedCancel())
        .children("Cancel"),
    ),
  ),
);

/**
 * Searches Everhour's tasks by name or key and emits the one chosen. The field
 * has focus when it appears.
 */
const EverhourTaskSearchNoDeps = EverhourTaskSearchDef.make({
  init: ($) =>
    $.set({ query: "", step: { _tag: "Idle" } }).run(HtmlCommand.focus(SearchField, () => Component.noop)),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedSearch: ($) =>
      $.model.query.trim() === "" || $.model.step._tag === "Searching"
        ? $.model
        : $.evolve({ step: { _tag: "Searching" } }).run(
            SearchEverhourTasks.make({ query: $.model.query }).pipe(
              Command.match({
                onSuccess: (tasks) => EverhourTaskSearchMessage.SucceededSearch({ tasks }),
                onFailure: (error) => EverhourTaskSearchMessage.FailedSearch({ message: error.message }),
              }),
            ),
          ),
    SucceededSearch: ($, { tasks }) => $.evolve({ step: { _tag: "Found", tasks } }),
    FailedSearch: ($, { message }) => $.evolve({ step: { _tag: "Failed", message } }),
    ClickedTask: ($, { task }) => $.emit(EverhourTaskSearchEvents.Picked({ task })),
    ClickedCancel: ($) => $.emit(EverhourTaskSearchEvents.Cancelled()),
  },
  view: everhourTaskSearchView,
});

export const EverhourTaskSearch = EverhourTaskSearchNoDeps.pipe(Component.provide(SearchEverhourTasks.layer));
