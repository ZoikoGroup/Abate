// frontend/src/components/DataTable.tsx
// Reusable accessible data table with sorting, filter slot, cursor "Load more",
// keyboard navigation, and all 9 StateView states.
import React, { useMemo, useState } from "react";
import { StateView, type ViewState } from "./StateView";

export type SortDirection = "asc" | "desc";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number;
  className?: string;
}

export interface DataTableProps<T> {
  caption: string;
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  state: ViewState;
  toolbar?: React.ReactNode;
  defaultSortKey?: string;
  defaultSortDir?: SortDirection;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void | Promise<void>;
  loadMoreLabel?: string;
  onRowActivate?: (row: T) => void;
}

export function DataTable<T>({
  caption,
  columns,
  rows,
  getRowKey,
  state,
  toolbar,
  defaultSortKey,
  defaultSortDir = "desc",
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  loadMoreLabel = "Load more",
  onRowActivate
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null);
  const [sortDir, setSortDir] = useState<SortDirection>(defaultSortDir);

  const handleSort = (colKey: string) => {
    if (sortKey === colKey) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(colKey);
      setSortDir("asc");
    }
  };

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      let cmp = 0;
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av - bv;
      } else {
        cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [rows, columns, sortKey, sortDir]);

  return (
    <div className="data-table-shell">
      {toolbar && (
        <div className="data-table-toolbar" role="region" aria-label={`${caption} filters`} style={{ marginBottom: "0.75rem" }}>
          {toolbar}
        </div>
      )}

      <StateView state={state}>
        <div className="table-responsive" tabIndex={0} aria-label={caption}>
          <table className="data-table">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr>
                {columns.map((col) => {
                  const isSorted = sortKey === col.key;
                  const ariaSort = col.sortValue
                    ? isSorted
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                    : undefined;
                  return (
                    <th key={col.key} scope="col" aria-sort={ariaSort} className={col.className}>
                      {col.sortValue ? (
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => handleSort(col.key)}
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            font: "inherit",
                            fontWeight: 600,
                            color: "inherit",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem"
                          }}
                        >
                          <span>{col.header}</span>
                          <span aria-hidden="true">
                            {isSorted ? (sortDir === "asc" ? "▲" : "▼") : "⇅"}
                          </span>
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr
                  key={getRowKey(row)}
                  tabIndex={onRowActivate ? 0 : undefined}
                  onClick={onRowActivate ? () => onRowActivate(row) : undefined}
                  onKeyDown={
                    onRowActivate
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onRowActivate(row);
                          }
                        }
                      : undefined
                  }
                  style={onRowActivate ? { cursor: "pointer" } : undefined}
                >
                  {columns.map((col) => (
                    <td key={col.key} className={col.className}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {hasMore && onLoadMore && (
          <div style={{ display: "flex", justifyContent: "center", marginTop: "0.75rem" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void onLoadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? "Loading more..." : loadMoreLabel}
            </button>
          </div>
        )}
      </StateView>
    </div>
  );
}
