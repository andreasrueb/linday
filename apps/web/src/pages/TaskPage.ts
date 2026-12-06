import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Head from "effect/ui/Head";
import * as Router from "effect/ui/Router";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { dayOf, type DayKind, Command as LindayCommand } from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type BadgeStatus, taskBadge } from "@/lib/badge";
import { formatDay } from "@/lib/format";
import { EstimatePicker } from "../components/EstimatePicker";
import { EverhourTaskPicker } from "../components/EverhourTaskPicker";
import { LabelBadge } from "../components/LabelBadge";
import { LabelPicker } from "../components/LabelPicker";
import { StatusBadge } from "../components/StatusBadge";
import { TimeEntryList } from "../components/TimeEntryList";
import { GetLinearLink } from "../io/linear";
import { refusalText } from "@/lib/refusals";
import { GetTask, ignoreRefusal, reportRefusal, RunCommand, RunCommands, runIgnoringRefusal } from "../io/tasks";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "../ui/Breadcrumb";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Markdown } from "../ui/Markdown";
import { ArrowLeft, ExternalLink } from "../ui/icons";
import { Separator } from "../ui/Separator";
import { Placeholder } from "../ui/Placeholder";

const localZone = DateTime.zoneMakeLocal();

const STATUS_LABELS: Record<BadgeStatus, string> = {
  backlog: "Backlog",
  todo: "Not started",
  paused: "Paused",
  in_progress: "In Progress",
  done: "Done",
};

const KIND_LABELS: Record<DayKind, string> = {
  planned: "Planned",
  carried: "Carried over",
  worked: "Worked",
  unplanned: "Removed",
};

const Saved = Schema.Struct({ title: Schema.String, description: Schema.NullOr(Schema.String) });

export const TaskPageMessage = UiSchema.TaggedEnum({
  /** The task as saved, read again: a title or description that changed replaces what the fields show. */
  ReadTask: { saved: Schema.NullOr(Saved) },
  ClickedBack: {},
  UpdatedTitle: { title: Schema.String },
  PressedEnterInTitle: {},
  BlurredTitle: {},
  UpdatedDescription: { description: Schema.String },
  BlurredDescription: {},
  FailedSaveTitle: { reason: Schema.String },
  FailedSaveDescription: { reason: Schema.String },
  ClickedAction: { commands: Schema.Array(LindayCommand) },
  PickedEstimate: { minutes: Schema.NullOr(Schema.Number) },
});
export type TaskPageMessage = typeof TaskPageMessage.Type;

const TitleField = Html.ref("TaskTitle", "input");

const TaskPageDef = Html.component({
  name: "TaskPage",
  props: Schema.Struct({ id: Schema.String, today: Schema.String }),
  model: Schema.Struct({
    /** The title and description as typed. */
    title: Schema.String,
    description: Schema.String,
    /** The saved title and description last seen, to tell a change from a new read. */
    saved: Schema.NullOr(Saved),
    /** What a save on its way sends, until the task is read back with it or it is refused. */
    sending: Schema.Struct({ title: Schema.NullOr(Schema.String), description: Schema.NullOr(Schema.String) }),
    /** Why the last save of the title or description was refused. */
    titleError: Schema.NullOr(Schema.String),
    descriptionError: Schema.NullOr(Schema.String),
  }),
  message: TaskPageMessage,
  queries: {
    task: {
      query: GetTask,
      args: ({ props }) => ({ id: props.id }),
      onChange: (result) => {
        const task = Option.getOrNull(AsyncResult.getOrElse(result, Option.none))?.task;
        return TaskPageMessage.ReadTask({
          saved: task === undefined ? null : { title: task.title, description: task.description },
        });
      },
    },
    link: { query: GetLinearLink, args: ({ props }) => ({ taskId: props.id }) },
  },
});

type Draw = Html.H<TaskPageMessage>;

const Heading = (h: Draw, text: string) =>
  h.span.class("text-[11px] font-medium uppercase tracking-wider text-muted-foreground").children(text);

const FieldError = (h: Draw, error: string | null) =>
  error !== null && h.p.attr("role", "alert").class("mt-1 text-[12px] text-destructive").children(error);

const fromLinearOf = (link: AsyncResult.AsyncResult<Option.Option<{ readonly state: string }>, never>) =>
  Option.getOrNull(AsyncResult.getOrElse(link, Option.none))?.state === "linked";

const taskPageView = TaskPageDef.view((h, model) => {
  if (AsyncResult.isInitial(h.queries.task)) return Placeholder(h, "Loading...");
  const detail = Option.getOrNull(AsyncResult.getOrElse(h.queries.task, Option.none));
  if (detail === null) return Placeholder(h, "Task not found");
  const { task } = detail;
  const { today } = h.props;
  const taskId = task.id;
  const link = Option.getOrNull(AsyncResult.getOrElse(h.queries.link, Option.none));
  // A linked task's title and description belong to Linear.
  const fromLinear = fromLinearOf(h.queries.link);
  const running = task.runningSinceMs !== null;
  const badge = taskBadge(task.status, running);
  const actions: ReadonlyArray<{ readonly label: string; readonly commands: ReadonlyArray<LindayCommand> }> =
    task.status === "done"
      ? [{ label: "Reopen", commands: [{ _tag: "Reopen", taskId }] }]
      : [
          running
            ? { label: "Pause", commands: [{ _tag: "Pause", taskId }] }
            : { label: task.status === "started" ? "Resume" : "Start", commands: [{ _tag: "Start", taskId }] },
          { label: "Finish", commands: [{ _tag: "Finish", taskId }] },
        ];

  // Every day the task was on, or has time on, newest first.
  const runningDay = task.runningSinceMs === null ? null : dayOf(task.runningSinceMs, localZone);
  const days = [
    ...new Set([
      ...detail.days.map((d) => d.day),
      ...detail.entries.map((e) => e.day),
      ...(runningDay === null ? [] : [runningDay]),
    ]),
  ].sort((a, b) => b.localeCompare(a));
  const kindOf = new Map(detail.days.map((d) => [d.day, d.kind]));

  return h.div.class("flex h-full flex-col").children(
    h.div.class("flex items-center gap-2 border-b px-4 py-2.5").children(
      h.button
        .attrs({ type: "button", "aria-label": "Back", title: "Back" })
        .class("rounded p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground")
        .on("click", TaskPageMessage.ClickedBack())
        .children(Icon(h, ArrowLeft, "h-4 w-4")),
      Breadcrumb(h).children(
        BreadcrumbList(h).children(BreadcrumbItem(h).children(BreadcrumbPage(h, "text-[13px]").children(task.title))),
      ),
    ),
    h.div.class("flex min-h-0 flex-1").children(
      h.div.class("flex-1 overflow-y-auto p-6").children(
        h.input
          .ref(TitleField)
          .attrs({ placeholder: "Task title...", readonly: fromLinear ? "" : undefined })
          .class("w-full border-none bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground/60")
          .value(model.title)
          .on("input", ({ value }) => TaskPageMessage.UpdatedTitle({ title: value }))
          .on("keydown", ({ key }) => (key === "Enter" ? TaskPageMessage.PressedEnterInTitle() : undefined))
          .on("blur", TaskPageMessage.BlurredTitle()),
        FieldError(h, model.titleError),
        link !== null &&
          h.div.class("mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground").children(
            h.a
              .attrs({ href: link.remote.url, target: "_blank", rel: "noreferrer" })
              .class("inline-flex items-center gap-1 font-mono text-foreground hover:underline")
              .children(link.remote.identifier, Icon(h, ExternalLink, "size-3")),
            h.span(`· ${link.remote.stateName}`),
            link.remote.estimate !== null && h.span(`· ${link.remote.estimate} points`),
            link.remote.labels.length > 0 && h.span(`· ${link.remote.labels.join(", ")}`),
            h.span(
              `· ${fromLinear ? "Title and description come from Linear." : "No longer yours in Linear; this task is local now."}`,
            ),
          ),
        task.labels.length > 0 &&
          h.div.class("mt-3 flex flex-wrap gap-1").children(task.labels.map((label) => LabelBadge(h, label).key(label.id))),
        // Linear's description is Markdown and only read; the user's own is plain text to edit.
        fromLinear
          ? model.description.trim() === ""
            ? h.p.class("mt-4 text-[13px] text-muted-foreground/40").children("No description in Linear")
            : h.section.attr("aria-label", "Description").class("mt-4").children(Markdown(h, model.description))
          : h.textarea
              .attrs({ placeholder: "Add a description..." })
              .class(
                "mt-4 min-h-[200px] w-full resize-none border-none bg-transparent text-[13px] leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground/40",
              )
              .value(model.description)
              .on("input", ({ value }) => TaskPageMessage.UpdatedDescription({ description: value }))
              .on("blur", TaskPageMessage.BlurredDescription()),
        FieldError(h, model.descriptionError),
      ),
      h.div.class("w-64 shrink-0 overflow-y-auto border-l bg-muted/20").children(
        h.div.class("flex flex-col gap-3 p-4").children(
          h.div.children(
            Heading(h, "Status"),
            h.div
              .class("mt-1 flex items-center gap-2 px-2 py-1.5 text-[13px]")
              .children(StatusBadge(h, badge), h.span(STATUS_LABELS[badge])),
            h.div.class("mt-1 flex gap-1.5 px-2").children(
              actions.map((action) =>
                Button(h, { variant: "outline", size: "sm", className: "h-7 text-[12px]" })
                  .key(action.label)
                  .on("click", TaskPageMessage.ClickedAction({ commands: action.commands }))
                  .children(action.label),
              ),
            ),
          ),
          h.div.children(
            Heading(h, "Estimate"),
            h.div.class("mt-1").children(
              EstimatePicker(h, {
                props: { value: task.estimateMinutes, today },
                onEmit: { Picked: ({ minutes }) => TaskPageMessage.PickedEstimate({ minutes }) },
              }),
            ),
          ),
          h.div.children(
            Heading(h, "Labels"),
            h.div.class("mt-1").children(LabelPicker(h, { props: { taskId, currentLabels: task.labels } })),
          ),
          EverhourTaskPicker(h, { props: { taskId, fromLinear } }),
          Separator(h),
          h.div.children(
            Heading(h, "Time Tracked"),
            h.div.class("mt-1").children(
              days.length === 0
                ? h.div.class("px-2 py-1.5 text-[13px] text-muted-foreground").children("No time entries yet")
                : h.div.class("flex flex-col gap-2").children(
                    days.map((day) => {
                      const kind = kindOf.get(day);
                      return h.div.key(day).children(
                        h.div
                          .class("flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-muted-foreground")
                          .children(h.span(formatDay(day, today)), kind !== undefined && h.span(`· ${KIND_LABELS[kind]}`)),
                        TimeEntryList(h, {
                          key: day,
                          props: {
                            taskId,
                            day,
                            entries: detail.entries.filter((e) => e.day === day),
                            runningSinceMs: runningDay === day ? task.runningSinceMs : null,
                          },
                        }),
                      );
                    }),
                  ),
            ),
          ),
        ),
      ),
    ),
  );
});

const savedTask = ($: {
  readonly queries: {
    readonly task: AsyncResult.AsyncResult<
      Option.Option<{ readonly task: { readonly id: string; readonly title: string; readonly description: string | null } }>,
      never
    >;
  };
}) => Option.getOrNull(AsyncResult.getOrElse($.queries.task, Option.none))?.task ?? null;

/**
 * A task's page: back, the title (Enter or leaving the field saves it; a blank
 * one goes back to the saved title) and description (a refused save says why
 * under the field and shows the saved value again), read-only when the task
 * belongs to Linear, with the issue's link; status with Start, Pause, Resume,
 * Finish or Reopen; estimate, labels, the Everhour task, and the time tracked
 * per day.
 */
export const TaskPageNoDeps = TaskPageDef.make({
  init: () => ({
    title: "",
    description: "",
    saved: null,
    sending: { title: null, description: null },
    titleError: null,
    descriptionError: null,
  }),
  update: {
    ReadTask: ($, { saved }) => {
      if (saved === null) return $.model;
      const { saved: before, sending } = $.model;
      // A change saved here replaces the draft only while it still says what
      // was sent; what was typed after the save stays.
      const replaces = (changed: boolean, draft: string, sent: string | null) => changed && (sent === null || draft === sent);
      const savedDescription = saved.description ?? "";
      return $.evolve({
        saved,
        title: (title) => (replaces(before === null || before.title !== saved.title, title, sending.title) ? saved.title : title),
        description: (description) =>
          replaces(before === null || before.description !== saved.description, description, sending.description)
            ? savedDescription
            : description,
        sending: {
          title: sending.title === saved.title ? null : sending.title,
          description: sending.description === savedDescription ? null : sending.description,
        },
      });
    },
    ClickedBack: ($) => $.run(Router.Back.make().pipe(Command.asNoop)),
    UpdatedTitle: ($, { title }) => $.evolve({ title, titleError: null }),
    PressedEnterInTitle: ($) => $.run(HtmlCommand.blur(TitleField, () => Component.noop)),
    BlurredTitle: ($) => {
      const task = savedTask($);
      if (task === null || fromLinearOf($.queries.link)) return $.model;
      const title = $.model.title.trim();
      // A blank title is not saved; the saved one comes back.
      if (title === "" || title === task.title) return $.evolve({ title: task.title });
      return $.evolve({ title, sending: { ...$.model.sending, title } }).run(
        RunCommand.make({ command: { _tag: "UpdateTask", taskId: task.id, title } }).pipe(
          reportRefusal((reason) => TaskPageMessage.FailedSaveTitle({ reason })),
        ),
      );
    },
    UpdatedDescription: ($, { description }) => $.evolve({ description, descriptionError: null }),
    BlurredDescription: ($) => {
      const task = savedTask($);
      if (task === null || fromLinearOf($.queries.link)) return $.model;
      const description = $.model.description === "" ? null : $.model.description;
      if (description === task.description) return $.model;
      return $.evolve({ sending: { ...$.model.sending, description: $.model.description } }).run(
        RunCommand.make({ command: { _tag: "UpdateTask", taskId: task.id, description } }).pipe(
          reportRefusal((reason) => TaskPageMessage.FailedSaveDescription({ reason })),
        ),
      );
    },
    // The saved value comes back, unless more was typed since the save.
    FailedSaveTitle: ($, { reason }) =>
      $.evolve({
        title: (title) => (title === $.model.sending.title ? (savedTask($)?.title ?? title) : title),
        sending: { ...$.model.sending, title: null },
        titleError: refusalText(reason, "The title could not be saved."),
      }),
    FailedSaveDescription: ($, { reason }) =>
      $.evolve({
        description: (description) => {
          const task = savedTask($);
          return task !== null && description === $.model.sending.description ? (task.description ?? "") : description;
        },
        sending: { ...$.model.sending, description: null },
        descriptionError: refusalText(reason, "The description could not be saved."),
      }),
    ClickedAction: ($, { commands }) => $.run(RunCommands.make({ commands }).pipe(ignoreRefusal)),
    PickedEstimate: ($, { minutes }) =>
      $.run(runIgnoringRefusal({ _tag: "UpdateTask", taskId: $.props.id, estimateMinutes: minutes })),
  },
  head: () => [Head.title("Task")],
  view: taskPageView,
});

export const TaskPage = TaskPageNoDeps.pipe(
  Component.provide([GetTask.layer, GetLinearLink.layer, RunCommand.layer, RunCommands.layer]),
);
