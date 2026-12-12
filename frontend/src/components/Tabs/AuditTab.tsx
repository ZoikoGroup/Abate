// frontend/src/components/Tabs/AuditTab.tsx
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchAuditEventsPage,
  createTenantExport,
  mintExportDownloadLink,
  downloadSignedExportBundle,
  type AuditEvent,
  PRESET_TENANTS
} from "../../api/client";
import { DataTable, type DataTableColumn } from "../DataTable";
import type { ViewState } from "../StateView";
import { formatTenantDateTime } from "../../utils/datetime";

interface AuditTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token?: string | null;
  displayTimezone?: string | null;
  auditEvents: AuditEvent[];
  onRefresh: () => void | Promise<void>;
}

const PAGE_SIZE = 50;

export function AuditTab({ currentTenant, token, displayTimezone, auditEvents, onRefresh }: AuditTabProps) {
  const [fetchedRows, setFetchedRows] = useState<AuditEvent[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ message: string; requestId: string } | null>(null);

  // Allow-listed server-side filter inputs
  const [commandFilter, setCommandFilter] = useState("");
  const [resourceTypeFilter, setResourceTypeFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [resultFilter, setResultFilter] = useState("");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");

  const rows = token && fetchedRows !== null ? fetchedRows : auditEvents;

  const loadPage = useCallback(
    async (opts: { append?: boolean; cursor?: string | null } = {}) => {
      if (!token) {
        await Promise.resolve(onRefresh());
        return;
      }
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setRefreshing(true);
        setStatusMsg(null);
      }
      setErrorState(null);
      try {
        const page = await fetchAuditEventsPage(token, {
          limit: PAGE_SIZE,
          cursor: opts.cursor || undefined,
          command: commandFilter || undefined,
          resourceType: resourceTypeFilter || undefined,
          actor: actorFilter || undefined,
          result: resultFilter || undefined,
          from: fromFilter ? new Date(fromFilter).toISOString() : undefined,
          to: toFilter ? new Date(toFilter).toISOString() : undefined
        });
        setFetchedRows((prev) => (opts.append ? [...(prev ?? []), ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        if (!opts.append) {
          setStatusMsg(`Refreshed ${currentTenant.name} audit log (${page.items.length} events loaded).`);
        }
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          setErrorState({ message: err.message, requestId: err.requestId });
        } else {
          setErrorState({
            message: err instanceof Error ? err.message : "Failed to load audit log.",
            requestId: "client-error"
          });
        }
      } finally {
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [token, onRefresh, commandFilter, resourceTypeFilter, actorFilter, resultFilter, fromFilter, toFilter, currentTenant.name]
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchAuditEventsPage(token, { limit: PAGE_SIZE })
      .then((page) => {
        if (cancelled) return;
        setFetchedRows(page.items);
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setErrorState(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setErrorState({ message: err.message, requestId: err.requestId });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id]);

  const handleExportAuditBundle = async () => {
    if (!token) return;
    setExporting(true);
    setErrorState(null);
    try {
      const artifact = await createTenantExport(token, "AUDIT_LOG");
      const link = await mintExportDownloadLink(token, artifact.id);
      const bundleText = await downloadSignedExportBundle(token, artifact.id, link.token);
      if (typeof window !== "undefined") {
        const blob = new Blob([bundleText], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `abate-audit-export-${artifact.id.slice(0, 8)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setStatusMsg(`Exported signed audit bundle (SHA-256: ${artifact.sha256.slice(0, 16)}...).`);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorState({ message: err.message, requestId: err.requestId });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : "Failed to export signed audit bundle.",
          requestId: "export-error"
        });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleClearFilters = () => {
    setCommandFilter("");
    setResourceTypeFilter("");
    setActorFilter("");
    setResultFilter("");
    setFromFilter("");
    setToFilter("");
  };

  const columns: DataTableColumn<AuditEvent>[] = [
    {
      key: "id",
      header: "Event ID",
      className: "monospace text-sm",
      sortValue: (evt) => Number(evt.id) || evt.id,
      render: (evt) => <>#{evt.id}</>
    },
    {
      key: "occurred_at",
      header: "Occurred At",
      className: "text-sm",
      sortValue: (evt) => Date.parse(evt.occurred_at) || 0,
      render: (evt) => <>{formatTenantDateTime(evt.occurred_at, displayTimezone)}</>
    },
    {
      key: "command",
      header: "Command",
      sortValue: (evt) => evt.command || "",
      render: (evt) => <span className="command-pill">{evt.command}</span>
    },
    {
      key: "actor_id",
      header: "Actor",
      className: "monospace text-sm",
      sortValue: (evt) => evt.actor_id || "",
      render: (evt) => <>{evt.actor_id ? `${evt.actor_id.slice(0, 12)}...` : "—"}</>
    },
    {
      key: "purpose",
      header: "Purpose",
      className: "text-sm",
      sortValue: (evt) => evt.purpose || "",
      render: (evt) => <>{evt.purpose}</>
    },
    {
      key: "resource",
      header: "Resource Type & ID",
      className: "monospace text-sm",
      sortValue: (evt) => `${evt.resource_type}/${evt.resource_id}`,
      render: (evt) => (
        <>
          {evt.resource_type} / {evt.resource_id.slice(0, 8)}...
        </>
      )
    },
    {
      key: "result",
      header: "Result",
      sortValue: (evt) => evt.result || "",
      render: (evt) => (
        <span className={`status-pill ${evt.result === "SUCCESS" ? "status-live" : "status-error"}`}>
          {evt.result}
        </span>
      )
    },
    {
      key: "evidence_refs",
      header: "Evidence Refs",
      className: "text-sm monospace",
      render: (evt) => (
        <>{Array.isArray(evt.evidence_refs) ? evt.evidence_refs.join(", ") : JSON.stringify(evt.evidence_refs)}</>
      )
    }
  ];

  const tableState: ViewState = errorState
    ? { kind: "failed", requestId: errorState.requestId, message: errorState.message }
    : refreshing && rows.length === 0
      ? { kind: "loading", message: "Loading tenant audit events..." }
      : rows.length === 0
        ? {
            kind: "empty",
            reason: `No audit events match the current filters for ${currentTenant.name}.`
          }
        : { kind: "ok" };

  return (
    <div className="tab-pane">
      <div className="card">
        <div className="card-header">
          <div>
            <h3>Append-Only Audit Trail (Domain S01 / S10)</h3>
            <p className="card-desc">
              Every state mutation records an immutable audit log entry in the identical transaction as the business change.
            </p>
          </div>
          <span className="badge badge-aubergine">APPEND-ONLY DB ROLE</span>
        </div>

        <div className="callout-info">
          <strong>Database Role Hardening:</strong> In migration <code>0011_reliability.sql</code>, the application role is explicitly revoked from updating or deleting rows:
          <pre className="inline-code">REVOKE UPDATE, DELETE ON audit_event FROM abate_app;</pre>
          Audit records can never be mutated, backdated, or purged by the application runtime.
        </div>

        <div className="table-header-bar">
          <h4>Tenant Audit Records ({rows.length} Loaded{hasMore ? "+" : ""})</h4>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {token && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleExportAuditBundle()}
                disabled={exporting}
              >
                {exporting ? "Exporting..." : "⬇ Export Signed Audit Bundle"}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadPage({ append: false, cursor: null })}
              disabled={refreshing}
            >
              {refreshing ? "Refreshing..." : "↻ Refresh Log"}
            </button>
          </div>
        </div>

        {statusMsg && !errorState && (
          <div className="feedback-alert alert-success" role="status" style={{ marginBottom: "0.75rem" }}>
            <p>{statusMsg}</p>
          </div>
        )}

        <DataTable
          caption="Tenant Append-Only Audit Events"
          columns={columns}
          rows={rows}
          getRowKey={(evt) => String(evt.id)}
          state={tableState}
          defaultSortKey="occurred_at"
          defaultSortDir="desc"
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => loadPage({ append: true, cursor: nextCursor })}
          loadMoreLabel="Load more audit events"
          toolbar={
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadPage({ append: false, cursor: null });
              }}
              style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "flex-end" }}
            >
              <label className="text-sm">
                Command
                <input
                  type="text"
                  className="form-input"
                  value={commandFilter}
                  onChange={(e) => setCommandFilter(e.target.value)}
                  placeholder="e.g. organization.create"
                  aria-label="Filter by command"
                />
              </label>
              <label className="text-sm">
                Actor ID
                <input
                  type="text"
                  className="form-input"
                  value={actorFilter}
                  onChange={(e) => setActorFilter(e.target.value)}
                  placeholder="Principal UUID"
                  aria-label="Filter by actor"
                />
              </label>
              <label className="text-sm">
                Result
                <select
                  className="form-input"
                  value={resultFilter}
                  onChange={(e) => setResultFilter(e.target.value)}
                  aria-label="Filter by result"
                >
                  <option value="">All</option>
                  <option value="SUCCESS">SUCCESS</option>
                  <option value="DENIED">DENIED</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </label>
              <label className="text-sm">
                From
                <input
                  type="datetime-local"
                  className="form-input"
                  value={fromFilter}
                  onChange={(e) => setFromFilter(e.target.value)}
                  aria-label="Filter from date"
                />
              </label>
              <label className="text-sm">
                To
                <input
                  type="datetime-local"
                  className="form-input"
                  value={toFilter}
                  onChange={(e) => setToFilter(e.target.value)}
                  aria-label="Filter to date"
                />
              </label>
              <button type="submit" className="btn btn-primary btn-sm" disabled={refreshing}>
                Apply Filters
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleClearFilters}>
                Clear
              </button>
            </form>
          }
        />
      </div>
    </div>
  );
}
