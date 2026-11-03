import { useCallback, useState } from "react";
import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCw, Trash2, Database } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteRowsFn, tableRowsAtom } from "@/atoms/data";
import { TABLES, type TableName } from "@/data/schema";
import { cn } from "@/lib/utils";

const NO_ROWS: ReadonlyArray<Record<string, unknown>> = [];

export function DataExplorerTable() {
  const [selectedTable, setSelectedTable] = useState<TableName>("tasks");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const rowsAtom = tableRowsAtom(selectedTable);
  const result = useAtomValue(rowsAtom);
  const refresh = useAtomRefresh(rowsAtom);
  const deleteRows = useAtomSet(deleteRowsFn, { mode: "promise" });

  const rows = AsyncResult.getOrElse(result, () => NO_ROWS);
  const loading = AsyncResult.isInitial(result) || result.waiting;
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  const supportsDelete = selectedTable !== "task_labels";

  const selectTable = useCallback((table: TableName) => {
    setSelectedTable(table);
    setSelectedIds(new Set());
    setDeleteError(null);
  }, []);

  const toggleRow = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    if (selectedIds.size === rows.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => String(r.id))));
    }
  }, [rows, selectedIds]);

  const handleDelete = useCallback(async () => {
    if (selectedIds.size === 0 || selectedTable === "task_labels") return;
    setDeleting(true);
    setDeleteError(null);
    try {
      // The table refreshes by itself once the rows are gone.
      await deleteRows({ table: selectedTable, ids: [...selectedIds] });
      setSelectedIds(new Set());
    } catch (err) {
      setDeleteError(err instanceof Error && err.message ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }, [selectedIds, selectedTable, deleteRows]);

  const formatCell = (value: unknown): string => {
    if (value === null || value === undefined) return "—";
    if (typeof value === "string" && value.length > 60)
      return value.slice(0, 60) + "...";
    return String(value);
  };

  return (
    <div className="rounded-lg border bg-card p-5">
      <h3 className="text-[13px] font-semibold text-foreground">
        Data Explorer
      </h3>
      <p className="mt-1 text-[12px] text-muted-foreground">
        Browse and manage raw database tables.
      </p>

      {/* Controls */}
      <div className="mt-3 flex items-center gap-2">
        <div className="flex items-center gap-1.5">
          <Database className="size-3.5 text-muted-foreground" />
          <select
            value={selectedTable}
            onChange={(e) => selectTable(e.target.value as TableName)}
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

        <Button
          variant="ghost"
          size="sm"
          onClick={refresh}
          disabled={loading}
          className="gap-1 text-[12px]"
        >
          <RefreshCw className={cn("size-3", loading && "animate-spin")} />
          Refresh
        </Button>

        {supportsDelete && selectedIds.size > 0 && (
          <Button
            variant="destructive"
            size="sm"
            onClick={handleDelete}
            disabled={deleting}
            className="ml-auto gap-1 text-[12px]"
          >
            <Trash2 className="size-3" />
            Delete {selectedIds.size} row{selectedIds.size > 1 ? "s" : ""}
          </Button>
        )}
      </div>

      {deleteError && (
        <p role="alert" className="mt-2 text-[12px] text-destructive">
          {deleteError}
        </p>
      )}

      {/* Table */}
      {loading ? (
        <p className="mt-4 text-[12px] text-muted-foreground">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-[12px] text-muted-foreground">
          No rows found.
        </p>
      ) : (
        <div className="mt-3 max-h-[400px] overflow-auto rounded border">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur-sm">
              <tr>
                {supportsDelete && (
                  <th className="w-8 px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={
                        selectedIds.size === rows.length && rows.length > 0
                      }
                      onChange={toggleAll}
                      className="rounded border-input"
                    />
                  </th>
                )}
                {columns.map((col) => (
                  <th
                    key={col}
                    className="whitespace-nowrap px-2 py-1.5 text-left font-medium text-muted-foreground"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const id = String(row.id ?? i);
                return (
                  <tr
                    key={id}
                    className={cn(
                      "border-t hover:bg-muted/30",
                      selectedIds.has(id) && "bg-primary/5",
                    )}
                  >
                    {supportsDelete && (
                      <td className="px-2 py-1">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(id)}
                          onChange={() => toggleRow(id)}
                          className="rounded border-input"
                        />
                      </td>
                    )}
                    {columns.map((col) => (
                      <td
                        key={col}
                        className="max-w-[200px] truncate whitespace-nowrap px-2 py-1 font-mono"
                      >
                        {formatCell(row[col])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
