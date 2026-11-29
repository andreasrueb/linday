import * as Command from "@effect/ui/Command";
import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { Popover } from "@effect/ui-kit/Popover";
import { Label } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AddLabelByName, GetLabels, RunCommand } from "../io/tasks";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Plus, Tag } from "../ui/icons";
import { Input } from "../ui/Input";
import { PopoverContent } from "../ui/Popover";
import { Separator } from "../ui/Separator";
import { toggled } from "@/lib/utils";

/** The colours a new label can have; blue unless another is chosen. */
const PRESET_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899"];
const DEFAULT_COLOR = "#3b82f6";

export const LabelPickerMessage = UiSchema.TaggedEnum({
  RequestedOpenPicker: {},
  RequestedClosePicker: {},
  ClickedLabel: { labelId: Schema.String },
  UpdatedName: { name: Schema.String },
  PressedEnterInName: {},
  ClickedCreate: {},
  ClickedColor: { color: Schema.String },
  SucceededAddLabelByName: {},
});
export type LabelPickerMessage = typeof LabelPickerMessage.Type;

const LabelPickerDef = Html.component({
  name: "LabelPicker",
  props: Schema.Struct({ taskId: Schema.String, currentLabels: Schema.Array(Label) }),
  model: Schema.Struct({ open: Schema.Boolean, name: Schema.String, color: Schema.String }),
  message: LabelPickerMessage,
  queries: { labels: { query: GetLabels, args: () => ({}) } },
  restore: (model) => ({ ...model, open: false }),
});

const NO_LABELS: ReadonlyArray<Label> = [];

const labelPickerView = LabelPickerDef.view((h, model) => {
  const { currentLabels } = h.props;
  const labels = AsyncResult.getOrElse(h.queries.labels, () => NO_LABELS);
  const assigned = new Set(currentLabels.map((label) => label.id));
  return Popover(h, {
    // Shifted into the window at its edge, not flipped to the trigger's end.
    props: { open: model.open, align: "start", sideOffset: 4, collisionAvoidance: { align: "shift" } },
    onEmit: {
      RequestedOpen: () => LabelPickerMessage.RequestedOpenPicker(),
      RequestedClose: () => LabelPickerMessage.RequestedClosePicker(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.div(
        popover
          .trigger({
            element: Button(h, {
              variant: "ghost",
              size: "sm",
              className: "h-auto justify-start gap-2 px-2 py-1.5 font-normal",
            }),
          })
          .children(
            Icon(h, Tag, "h-3.5 w-3.5"),
            currentLabels.length > 0
              ? `${currentLabels.length} label${currentLabels.length > 1 ? "s" : ""}`
              : "Add label",
          ),
        PopoverContent(h, popover, {
          className: "w-64 p-2",
          children: [
            h.div.class("flex flex-col gap-0.5").children(
              labels.map((label) =>
                h.button
                  .key(label.id)
                  .attr("type", "button")
                  .class("flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent")
                  .on("click", LabelPickerMessage.ClickedLabel({ labelId: label.id }))
                  .children(
                    h.span.class("inline-block h-3 w-3 shrink-0 rounded-sm border").style({
                      backgroundColor: assigned.has(label.id) ? label.color : "transparent",
                      borderColor: label.color,
                    }),
                    h.span.class("flex-1 text-left").children(label.name),
                  ),
              ),
            ),
            labels.length > 0 && Separator(h, { className: "my-2" }),
            h.div.class("flex flex-col gap-2").children(
              h.div.class("flex items-center gap-2").children(
                Input(h, { className: "h-7 text-xs" })
                  .attr("placeholder", "New label...")
                  .value(model.name)
                  .on("input", ({ value }) => LabelPickerMessage.UpdatedName({ name: value }))
                  .on("keydown", ({ key }) => (key === "Enter" ? LabelPickerMessage.PressedEnterInName() : undefined)),
                Button(h, { variant: "ghost", size: "sm", className: "h-7 w-7 shrink-0 p-0" })
                  .on("click", LabelPickerMessage.ClickedCreate())
                  .children(Icon(h, Plus, "h-3.5 w-3.5")),
              ),
              h.div.class("flex gap-1").children(
                PRESET_COLORS.map((color) =>
                  h.button
                    .key(color)
                    .attr("type", "button")
                    .class("h-5 w-5 rounded-full border-2 transition-transform hover:scale-110")
                    .style({ backgroundColor: color, borderColor: model.color === color ? "white" : "transparent" })
                    .on("click", LabelPickerMessage.ClickedColor({ color })),
                ),
              ),
            ),
          ],
        }),
      ),
  });
});

/** Sets the task's labels; a refusal changes nothing. */
const setLabels = (taskId: string, labelIds: ReadonlyArray<string>, onSuccess: () => LabelPickerMessage | Component.Noop) =>
  RunCommand.make({ command: { _tag: "SetLabels", taskId, labelIds: [...labelIds] } }).pipe(
    Command.match({ onSuccess, onFailure: () => Component.noop }),
  );

const createLabel = LabelPickerDef.update(($) => {
  const name = $.model.name.trim();
  if (name === "") return $.model;
  return $.run(
    AddLabelByName.make({ taskId: $.props.taskId, name, color: $.model.color }).pipe(
      Command.match({
        onSuccess: () => LabelPickerMessage.SucceededAddLabelByName(),
        onFailure: () => Component.noop,
      }),
    ),
  );
});

/**
 * The task page's labels: how many it has, opening every label to switch on or
 * off, and a field to create one with a colour (Enter or +), which the task
 * then gets. A name that exists already gives the task that label.
 */
export const LabelPickerNoDeps = LabelPickerDef.make({
  init: () => ({ open: false, name: "", color: DEFAULT_COLOR }),
  update: {
    RequestedOpenPicker: ($) => $.evolve({ open: true }),
    RequestedClosePicker: ($) => $.evolve({ open: false }),
    ClickedLabel: ($, { labelId }) => {
      const assigned = $.props.currentLabels.map((label) => label.id);
      return $.run(setLabels($.props.taskId, toggled(assigned, labelId), () => Component.noop));
    },
    UpdatedName: ($, { name }) => $.evolve({ name }),
    PressedEnterInName: createLabel,
    ClickedCreate: createLabel,
    ClickedColor: ($, { color }) => $.evolve({ color }),
    SucceededAddLabelByName: ($) => $.evolve({ name: "" }),
  },
  view: labelPickerView,
});

export const LabelPicker = LabelPickerNoDeps.pipe(
  Component.provide([GetLabels.layer, AddLabelByName.layer, RunCommand.layer]),
);
