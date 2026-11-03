import { useState } from "react";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCw, Database } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tableRowsAtom } from "@/atoms/data";
import { TABLES, type TableName } from "@/data/schema";
import { cn } from "@/lib/utils";

const NO_ROWS: ReadonlyArray<Record<string, unknown>> = [];

const formatCell = (value: unknown): string => {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" && value.length > 60) return value.slice(0, 60) + "...";
  return String(value);
};

/** Read-only view of the raw tables. Changes go through the app, which keeps the data consistent. */
export function DataExplorerTable() {
  const [selectedTable, setSelectedTable] = useState<TableName>("tasks");
  const rowsAtom = tableRowsAtom(selectedTable);
  const result = useAtomValue(rowsAtom);
  const refresh = useAtomRefresh(rowsAtom);

  const rows = AsyncResult.getOrElse(result, () => NO_ROWS);
  const loading = AsyncResult.isInitial(result) || result.waiting;
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">Data Explorer</h3>
      <p className="mt-1 text-[12px] text-muted-foreground">Browse the raw database tables.</p>

      <div className="mt-3 flex items-center gap-2">
        <div className="flex items-center gap-1.5">
          <Database className="size-3.5 text-muted-foreground" />
          <select
            value={selectedTable}
            onChange={(e) => setSelectedTable(e.target.value as TableName)}
            className="h-8 rounded border border-input bg-background px-2 text-[12px] text-foreground"
          >
            {TABLES.map((table) => (
              <option key={table} value={table}>
                {table}
              </option>
            ))}
          </select>
        </div>

        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {rows.length} rows
        </span>

        <Button variant="ghost" size="sm" onClick={refresh} disabled={loading} className="gap-1 text-[12px]">
          <RefreshCw className={cn("size-3", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <p className="mt-4 text-[12px] text-muted-foreground">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-[12px] text-muted-foreground">No rows found.</p>
      ) : (
        <div className="mt-3 max-h-[400px] overflow-auto rounded border">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur-sm">
              <tr>
                {columns.map((col) => (
                  <th key={col} className="whitespace-nowrap px-2 py-1.5 text-left font-medium text-muted-foreground">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={String(row.id ?? row.seq ?? i)} className="border-t hover:bg-muted/30">
                  {columns.map((col) => (
                    <td key={col} className="max-w-[200px] truncate whitespace-nowrap px-2 py-1 font-mono">
                      {formatCell(row[col])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
