import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import { Dialog } from "@effect/ui-kit/Dialog";
import { Menu } from "@effect/ui-kit/Menu";
import type { WorkSchedule } from "@linday/shared";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { estimateOptionsOn } from "@/lib/estimates";
import { GetWorkSchedules } from "../io/schedule";
import { Button } from "../ui/Button";
import { DialogContent, DialogTitle } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Triangle } from "../ui/icons";
import { MenuContent, MenuItem } from "../ui/Menu";

export const CreateTaskDialogMessage = UiSchema.TaggedEnum({
  UpdatedTitle: { title: Schema.String },
  UpdatedDescription: { description: Schema.String },
  RequestedOpenEstimate: {},
  RequestedCloseEstimate: {},
  PickedEstimate: { label: Schema.String },
  ClickedCreate: {},
  PressedCreateShortcut: {},
  RequestedCloseDialog: {},
});
export type CreateTaskDialogMessage = typeof CreateTaskDialogMessage.Type;

/**
 * `Submitted`: the new task, its title trimmed and a blank description left
 * out. `RequestedClose`: Escape, a press outside or the close button. The
 * parent stops drawing the dialog for either; each draw starts empty.
 */
export const CreateTaskDialogEvents = UiSchema.TaggedEnum({
  Submitted: {
    title: Schema.String,
    description: Schema.optional(Schema.String),
    estimateMinutes: Schema.optional(Schema.Number),
  },
  RequestedClose: {},
});

const CreateTaskDialogDef = Html.component({
  name: "CreateTaskDialog",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    title: Schema.String,
    description: Schema.String,
    /** The chosen estimate's label ("2h"), or `null` before one is chosen. */
    estimate: Schema.NullOr(Schema.String),
    estimateOpen: Schema.Boolean,
  }),
  message: CreateTaskDialogMessage,
  events: CreateTaskDialogEvents,
  queries: { schedules: { query: GetWorkSchedules, args: () => ({}) } },
});

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];

/** The estimates offered, with "1d" as long as a working day today. */
const optionsOf = (schedules: AsyncResult.AsyncResult<ReadonlyArray<WorkSchedule>, never>, today: string) =>
  estimateOptionsOn(
    AsyncResult.getOrElse(schedules, () => NO_VERSIONS),
    today,
  );

const createTaskDialogView = CreateTaskDialogDef.view((h, model) => {
  const options = optionsOf(h.queries.schedules, h.props.today);
  const canCreate = model.title.trim() !== "";
  // Before a choice, the option without an estimate ("None").
  const current = options.find((option) => (model.estimate === null ? option.value === null : option.label === model.estimate));
  return Dialog(h, {
    props: { open: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => CreateTaskDialogMessage.RequestedCloseDialog(),
      Settled: () => undefined,
    },
    view: (dialog) =>
      DialogContent(h, dialog, {
        className: "max-w-xl gap-0 overflow-hidden p-0",
        children: [
          h.div
            .class("flex items-center gap-2 border-b px-4 py-2.5")
            .children(
              h.div
                .class("flex h-5 w-5 items-center justify-center rounded bg-primary text-[9px] font-bold text-primary-foreground")
                .children("L"),
              h.span.class("text-xs text-muted-foreground").children("›"),
              DialogTitle(h, dialog, "text-[13px] font-medium").children("New task"),
            ),
          h.input
            .attr("placeholder", "Task title")
            .class(
              "w-full border-none bg-transparent px-4 pt-3 pb-1 text-base font-medium outline-none placeholder:text-muted-foreground/60",
            )
            .value(model.title)
            .on("input", ({ value }) => CreateTaskDialogMessage.UpdatedTitle({ title: value }))
            .on(
              "keydown",
              ({ key, meta, ctrl }) =>
                key === "Enter" && (meta || ctrl) ? CreateTaskDialogMessage.PressedCreateShortcut() : undefined,
              {
                preventDefault: true,
              },
            ),
          h.textarea
            .attrs({ placeholder: "Add description...", rows: "2" })
            .class(
              "min-h-[60px] w-full resize-none border-none bg-transparent px-4 pb-3 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/40",
            )
            .value(model.description)
            .on("input", ({ value }) => CreateTaskDialogMessage.UpdatedDescription({ description: value }))
            .on(
              "keydown",
              ({ key, meta, ctrl }) =>
                key === "Enter" && (meta || ctrl) ? CreateTaskDialogMessage.PressedCreateShortcut() : undefined,
              {
                preventDefault: true,
              },
            ),
          h.div.class("flex items-center justify-between border-t bg-muted/30 px-4 py-2.5").children(
            h.div.class("flex items-center gap-1").children(
              Menu(h, {
                props: {
                  open: model.estimateOpen,
                  items: options.map((option) => ({ value: option.label, label: option.label })),
                  align: "start",
                  // `DropdownMenuContent`'s gap below its trigger.
                  sideOffset: 4,
                },
                onEmit: {
                  RequestedOpen: () => CreateTaskDialogMessage.RequestedOpenEstimate(),
                  RequestedClose: () => CreateTaskDialogMessage.RequestedCloseEstimate(),
                  Picked: ({ value }) => CreateTaskDialogMessage.PickedEstimate({ label: value }),
                  Highlighted: () => undefined,
                  RequestedQuery: () => undefined,
                  Settled: () => undefined,
                },
                view: (menu) =>
                  h.div(
                    menu
                      .trigger({
                        element: Button(h, {
                          variant: "outline",
                          size: "sm",
                          className:
                            "h-auto gap-1.5 border-border px-2 py-1 text-[12px] text-foreground hover:bg-accent/50 [&_svg]:size-3",
                        }),
                      })
                      .children(Icon(h, Triangle, "h-3 w-3 text-muted-foreground"), current?.label ?? "Estimate"),
                    MenuContent(h, menu, {
                      children: options.map((option) => MenuItem(h, menu, option.label).children(option.label)),
                    }),
                  ),
              }),
            ),
            Button(h, { size: "sm", className: "h-7 text-[12px]" })
              .disabled(!canCreate)
              .on("click", CreateTaskDialogMessage.ClickedCreate())
              .children("Create task"),
          ),
        ],
      }) ?? h.text(""),
  });
});

/** Emits the new task, unless its title is blank. */
const submit = CreateTaskDialogDef.update(($) => {
  const title = $.model.title.trim();
  if (title === "") return $.model;
  const description = $.model.description.trim();
  const estimate = optionsOf($.queries.schedules, $.props.today).find((option) => option.label === $.model.estimate);
  return $.emit(
    CreateTaskDialogEvents.Submitted({
      title,
      ...(description === "" ? {} : { description }),
      ...(estimate === undefined || estimate.value === null ? {} : { estimateMinutes: estimate.value }),
    }),
  );
});

/**
 * "New task": a title, a description and an estimate. "Create task" or
 * ⌘Enter (Ctrl+Enter) emits the task; the parent creates it and stops drawing the dialog.
 * Drawn only while open, so each opening starts empty.
 */
export const CreateTaskDialogNoDeps = CreateTaskDialogDef.make({
  init: () => ({ title: "", description: "", estimate: null, estimateOpen: false }),
  update: {
    UpdatedTitle: ($, { title }) => $.evolve({ title }),
    UpdatedDescription: ($, { description }) => $.evolve({ description }),
    RequestedOpenEstimate: ($) => $.evolve({ estimateOpen: true }),
    RequestedCloseEstimate: ($) => $.evolve({ estimateOpen: false }),
    PickedEstimate: ($, { label }) => $.evolve({ estimate: label, estimateOpen: false }),
    ClickedCreate: submit,
    PressedCreateShortcut: submit,
    RequestedCloseDialog: ($) => $.emit(CreateTaskDialogEvents.RequestedClose()),
  },
  view: createTaskDialogView,
});

export const CreateTaskDialog = CreateTaskDialogNoDeps.pipe(Component.provide(GetWorkSchedules.layer));
