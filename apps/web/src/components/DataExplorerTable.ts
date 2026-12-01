import * as Component from "@effect/ui/Component";
import * as UiSchema from "@effect/ui/UiSchema";
import * as Html from "@effect/ui/html/Html";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TABLES, type TableName } from "@/data/schema";
import { cn } from "@/lib/utils";
import { GetTableRows, RefreshTableRows } from "../io/admin";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Database, RefreshCw } from "../ui/icons";

const Table = Schema.Literals(TABLES);

const NO_ROWS: ReadonlyArray<Record<string, unknown>> = [];

const formatCell = (value: unknown): string => {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" && value.length > 60) return value.slice(0, 60) + "...";
  return String(value);
};

const DataExplorerTableMessage = UiSchema.TaggedEnum({
  ChoseTable: { table: Schema.String },
  ClickedRefresh: {},
});
export type DataExplorerTableMessage = typeof DataExplorerTableMessage.Type;

const DataExplorerTableDef = Html.component({
  name: "DataExplorerTable",
  props: Schema.Struct({}),
  model: Schema.Struct({ table: Table }),
  message: DataExplorerTableMessage,
  queries: { rows: { query: GetTableRows, args: ({ model }) => ({ table: model.table }) } },
});

/**
 * Read-only view of the raw tables. Changes go through the app, which keeps
 * the data consistent.
 */
const DataExplorerTableNoDeps = DataExplorerTableDef.make({
  init: () => ({ table: "tasks" as const }),
  update: {
    ChoseTable: ($, { table }) => {
      const chosen = TABLES.find((name) => name === table);
      return chosen === undefined ? $.model : $.evolve({ table: chosen });
    },
    ClickedRefresh: ($) => $.run(RefreshTableRows.make({ table: $.model.table })),
  },
  view: (h, { table }) => {
    const result = h.queries.rows;
    const rows = AsyncResult.getOrElse(result, () => NO_ROWS);
    const loading = AsyncResult.isInitial(result) || result.waiting || h.isRunning(RefreshTableRows);
    const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];

    return h.div.class("rounded-lg border bg-card p-5").children(
      h.h3.class("text-[13px] font-semibold text-foreground").children("Data Explorer"),
      h.p.class("mt-1 text-[12px] text-muted-foreground").children("Browse the raw database tables."),
      h.div.class("mt-3 flex items-center gap-2").children(
        h.div.class("flex items-center gap-1.5").children(
          Icon(h, Database, "size-3.5 text-muted-foreground"),
          h.select
            .class("h-8 rounded border border-input bg-background px-2 text-[12px] text-foreground")
            .value(table)
            .on("change", ({ value }) => DataExplorerTableMessage.ChoseTable({ table: value }))
            .children(TABLES.map((name: TableName) => h.option.key(name).attr("value", name).children(name))),
        ),
        h.span
          .class("rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground")
          .children(`${rows.length} rows`),
        Button(h, { variant: "ghost", size: "sm", className: "gap-1 text-[12px]" })
          .disabled(loading)
          .on("click", DataExplorerTableMessage.ClickedRefresh())
          .children(Icon(h, RefreshCw, cn("size-3", loading && "animate-spin")), "Refresh"),
      ),
      loading
        ? h.p.class("mt-4 text-[12px] text-muted-foreground").children("Loading...")
        : rows.length === 0
          ? h.p.class("mt-4 text-[12px] text-muted-foreground").children("No rows found.")
          : h.div.class("mt-3 max-h-[400px] overflow-auto rounded border").children(
              h.table.class("w-full text-[11px]").children(
                h.thead
                  .class("sticky top-0 bg-muted/80 backdrop-blur-sm")
                  .children(
                    h.tr.children(
                      columns.map((column) =>
                        h.th
                          .key(column)
                          .class("whitespace-nowrap px-2 py-1.5 text-left font-medium text-muted-foreground")
                          .children(column),
                      ),
                    ),
                  ),
                h.tbody.children(
                  rows.map((row, i) =>
                    h.tr
                      .key(String(row.id ?? row.seq ?? i))
                      .class("border-t hover:bg-muted/30")
                      .children(
                        columns.map((column) =>
                          h.td
                            .key(column)
                            .class("max-w-[200px] truncate whitespace-nowrap px-2 py-1 font-mono")
                            .children(formatCell(row[column])),
                        ),
                      ),
                  ),
                ),
              ),
            ),
    );
  },
});

export const DataExplorerTable = DataExplorerTableNoDeps.pipe(Component.provide([GetTableRows.layer, RefreshTableRows.layer]));
