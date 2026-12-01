import * as Component from "@effect/ui/Component";
import type * as View from "@effect/ui/View";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as HtmlCommand from "@effect/ui/html/HtmlCommand";
import * as HtmlSubscription from "@effect/ui/html/HtmlSubscription";
import { Popover } from "@effect/ui-kit/Popover";
import { Label } from "@linday/shared";
import * as Schema from "effect/Schema";
import {
  BACKLOG_SORTS,
  BACKLOG_SOURCES,
  type BacklogSort,
  type BacklogSource,
  BacklogView,
  ESTIMATE_BUCKETS,
  type EstimateBucket,
  filterCount,
  NO_LABEL,
  withoutFilters,
} from "@/lib/backlogView";
import { cn, toggled } from "@/lib/utils";
import { Icon } from "../ui/Icon";
import { Search, SlidersHorizontal, X } from "../ui/icons";
import { PopoverContent } from "../ui/Popover";

const SORT_NAMES: Record<BacklogSort, string> = {
  manual: "Manual",
  newest: "Newest",
  oldest: "Oldest",
  estimate: "Estimate",
};
const ESTIMATE_NAMES: Record<EstimateBucket, string> = {
  none: "None",
  short: "Up to 1h",
  medium: "1h to 4h",
  long: "Over 4h",
};
const SOURCE_NAMES: Record<BacklogSource, string> = { linear: "Linear", own: "Own" };

const SearchField = Html.ref("BacklogSearch", "input");

const BacklogFilterBarMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { query: Schema.String },
  PressedEscapeInSearch: {},
  ClickedClearSearch: {},
  PressedSearchShortcut: {},
  RequestedOpenOptions: {},
  RequestedCloseOptions: {},
  ClickedOption: { view: BacklogView },
  ClickedClearFilters: {},
});
export type BacklogFilterBarMessage = typeof BacklogFilterBarMessage.Type;

/** What the user asks of the search text and the view, which the list or drawer owns. */
export const BacklogFilterBarEvents = UiSchema.TaggedEnum({
  RequestedQuery: { query: Schema.String },
  RequestedView: { view: BacklogView },
});

const BacklogFilterBarDef = Html.component({
  name: "BacklogFilterBar",
  props: Schema.Struct({
    view: BacklogView,
    query: Schema.String,
    /** How many tasks the backlog has, and how many the search and filters leave. */
    total: Schema.Number,
    shown: Schema.Number,
    /** The labels the filter offers (`labelChoices`), and whether "No label" is one. */
    labels: Schema.Array(Label),
    noLabel: Schema.Boolean,
    /** Whether a task comes from Linear, so the source filter means something. */
    hasSources: Schema.Boolean,
    /** Show "3 of 6" in the field, where no count stands beside it (the drawer). */
    count: Schema.Boolean,
    placeholder: Schema.String,
    /** Offer grouping by label: the list groups, the drawer never does. */
    grouping: Schema.Boolean,
    /** Where the options open: beside the drawer to the left, so its tasks stay in sight. */
    side: Schema.Literals(["bottom", "left"]),
    /** Text beside the icon of the view button, where there is room. */
    viewLabel: Schema.optional(Schema.String),
    /** Classes of the bar, which the drawer and the list size differently. */
    className: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({ optionsOpen: Schema.Boolean }),
  message: BacklogFilterBarMessage,
  events: BacklogFilterBarEvents,
});

const Section = <M, C extends View.Children<M>>(h: Html.H<M>, title: string, chips: C) =>
  h.div
    .key(title)
    .attrs({ role: "group", "aria-label": title })
    .children(
      h.div.class("mb-1.5 text-[11px] font-medium text-muted-foreground").children(title),
      h.div.class("flex flex-wrap gap-1").children(chips),
    );

const Chip = (h: Html.H<BacklogFilterBarMessage>, key: string, on: boolean, view: BacklogView) =>
  h.button
    .key(key)
    .attrs({ type: "button", "aria-pressed": on ? "true" : "false" })
    .class(
      "inline-flex h-6 items-center gap-1.5 rounded-md border px-2",
      on ? "border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
    )
    .on("click", BacklogFilterBarMessage.ClickedOption({ view }));

const backlogFilterBarView = BacklogFilterBarDef.view((h, model) => {
  const { view, query, total, shown, labels, noLabel, hasSources, count, placeholder, grouping, side, viewLabel, className } =
    h.props;
  const filters = filterCount(view);
  const changed = filters > 0 || view.sort !== "manual";
  const narrowedTo = count && shown !== total;
  const barId = "backlog-filter-bar";

  return Popover(h, {
    props: {
      open: model.optionsOpen,
      side,
      align: side === "left" ? "start" : "end",
      sideOffset: side === "left" ? 12 : 4,
      // The options hang on the whole bar, not the button: left of the drawer, or under the list's toolbar.
      anchor: barId,
    },
    onEmit: {
      RequestedOpen: () => BacklogFilterBarMessage.RequestedOpenOptions(),
      RequestedClose: () => BacklogFilterBarMessage.RequestedCloseOptions(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.div
        .id(barId)
        .class(cn("flex min-w-0 items-center gap-1.5", className))
        .children(
          h.label
            .class(
              "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border bg-background px-2 text-muted-foreground focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15",
            )
            .children(
              Icon(h, Search, "size-3.5 shrink-0"),
              h.input
                .ref(SearchField)
                .attrs({
                  "aria-label": "Search backlog",
                  placeholder: narrowedTo ? "Search" : placeholder,
                  autocomplete: "off",
                  spellcheck: "false",
                })
                .class(
                  "min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70",
                )
                .value(query)
                .on("input", ({ value }) => BacklogFilterBarMessage.UpdatedSearch({ query: value }))
                .on("keydown", ({ key }) => (key === "Escape" ? BacklogFilterBarMessage.PressedEscapeInSearch() : undefined)),
              narrowedTo && h.span.class("shrink-0 text-[11px] tabular-nums").children(`${shown} of ${total}`),
              query === "" &&
                !narrowedTo &&
                h.kbd
                  .class(
                    "inline-grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded border bg-muted px-1 font-sans text-[11px]",
                  )
                  .children("/"),
              query !== "" &&
                h.button
                  .attrs({ type: "button", "aria-label": "Clear search" })
                  .class("shrink-0 rounded p-0.5 hover:bg-accent hover:text-foreground")
                  .on("click", BacklogFilterBarMessage.ClickedClearSearch())
                  .children(Icon(h, X, "size-3.5")),
            ),
          popover
            .trigger({
              element: h.button
                .attrs({ type: "button", "aria-label": "View options", title: "Sort and filter" })
                .class(
                  "flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
                  changed
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                ),
            })
            .children(
              Icon(h, SlidersHorizontal, "size-3.5"),
              viewLabel,
              filters > 0 && h.span.class("tabular-nums").children(String(filters)),
            ),
          PopoverContent(h, popover, {
            className: "w-72 p-0 text-[12px]",
            children: [
              h.div
                .class("space-y-3 p-3")
                .children(
                  Section(h, "Sort", [
                    ...BACKLOG_SORTS.map((sort) =>
                      Chip(h, sort, view.sort === sort, { ...view, sort }).children(SORT_NAMES[sort]),
                    ),
                    view.sort !== "manual" &&
                      h.p
                        .class("w-full pt-0.5 text-[11px] text-muted-foreground")
                        .children("Dragging reorders in manual order only."),
                  ]),
                  grouping &&
                    Section(h, "Group", [
                      Chip(h, "label", view.grouped, { ...view, grouped: true }).children("By label"),
                      Chip(h, "none", !view.grouped, { ...view, grouped: false }).children("None"),
                    ]),
                ),
              h.div.class("space-y-3 border-t p-3").children(
                labels.length > 0 &&
                  Section(h, "Label", [
                    ...labels.map((label) =>
                      Chip(h, label.id, view.labels.includes(label.id), {
                        ...view,
                        labels: toggled(view.labels, label.id),
                      }).children(
                        h.span.class("size-2 shrink-0 rounded-full").style({ backgroundColor: label.color }),
                        h.span.class("max-w-32 truncate").children(label.name),
                      ),
                    ),
                    noLabel &&
                      Chip(h, NO_LABEL, view.labels.includes(NO_LABEL), {
                        ...view,
                        labels: toggled(view.labels, NO_LABEL),
                      }).children("No label"),
                  ]),
                Section(h, "Estimate", [
                  ...ESTIMATE_BUCKETS.map((bucket) =>
                    Chip(h, bucket, view.estimates.includes(bucket), {
                      ...view,
                      estimates: toggled(view.estimates, bucket),
                    }).children(ESTIMATE_NAMES[bucket]),
                  ),
                ]),
                hasSources &&
                  Section(h, "Source", [
                    ...BACKLOG_SOURCES.map((source) =>
                      Chip(h, source, view.sources.includes(source), {
                        ...view,
                        sources: toggled(view.sources, source),
                      }).children(SOURCE_NAMES[source]),
                    ),
                  ]),
              ),
              filters > 0 &&
                h.div
                  .class("flex items-center justify-between border-t px-3 py-2 text-[11px] text-muted-foreground")
                  .children(
                    h.span.class("tabular-nums").children(`${shown} of ${total} shown`),
                    h.button
                      .attr("type", "button")
                      .class("rounded px-1 py-0.5 font-medium text-foreground hover:bg-accent")
                      .on("click", BacklogFilterBarMessage.ClickedClearFilters())
                      .children("Clear filters"),
                  ),
            ],
          }),
        ),
  });
});

/**
 * The search field of the backlog and the one button holding its sort,
 * grouping and filters. The list and the drawer show the same view; the
 * text and the view belong to whoever draws the bar. "/" focuses the
 * search (not while typing or in a dialog); Escape clears it, then leaves it.
 */
export const BacklogFilterBar = BacklogFilterBarDef.make({
  init: () => ({ optionsOpen: false }),
  update: {
    UpdatedSearch: ($, { query }) => $.emit(BacklogFilterBarEvents.RequestedQuery({ query })),
    PressedEscapeInSearch: ($) =>
      $.props.query === ""
        ? $.run(HtmlCommand.blur(SearchField, () => Component.noop))
        : $.emit(BacklogFilterBarEvents.RequestedQuery({ query: "" })),
    ClickedClearSearch: ($) => $.emit(BacklogFilterBarEvents.RequestedQuery({ query: "" })),
    PressedSearchShortcut: ($) => $.run(HtmlCommand.focus(SearchField, () => Component.noop)),
    RequestedOpenOptions: ($) => $.evolve({ optionsOpen: true }),
    RequestedCloseOptions: ($) => $.evolve({ optionsOpen: false }),
    ClickedOption: ($, { view }) => $.emit(BacklogFilterBarEvents.RequestedView({ view })),
    ClickedClearFilters: ($) => $.emit(BacklogFilterBarEvents.RequestedView({ view: withoutFilters($.props.view) })),
  },
  // No check of the shift key: on many keyboards "/" is typed with it.
  subscriptions: () => [HtmlSubscription.shortcuts([{ key: "/", message: BacklogFilterBarMessage.PressedSearchShortcut() }])],
  view: backlogFilterBarView,
});
