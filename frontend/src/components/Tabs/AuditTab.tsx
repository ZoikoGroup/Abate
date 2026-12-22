// frontend/src/components/Tabs/AuditTab.tsx
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchAuditEventsPage,
  createTenantExport,
  fetchTenantExports,
  mintExportDownloadLink,
  downloadSignedExportBundle,
  type AuditEvent,
  type TenantExportArtifact,
  PRESET_TENANTS
} from "../../api/client";
import { DataTable, type DataTableColumn } from "../DataTable";
import type { ViewState } from "../StateView";
import { Badge, Card, DownloadIcon, PageHeader, RefreshCwIcon } from "../ui";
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
  const [exportsList, setExportsList] = useState<TenantExportArtifact[]>([]);
  const [loadingExports, setLoadingExports] = useState(false);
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

  const loadExports = useCallback(async () => {
    if (!token) return;
    setLoadingExports(true);
    try {
      const page = await fetchTenantExports(token, { limit: 25 });
      setExportsList(page.items);
    } catch {
      // Export list requires evidence.export permission; leave empty quietly for read-only roles
    } finally {
      setLoadingExports(false);
    }
  }, [token]);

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
    fetchTenantExports(token, { limit: 25 })
      .then((page) => {
        if (!cancelled) setExportsList(page.items);
      })
      .catch(() => {
        // Export list requires evidence.export permission; leave empty quietly for read-only roles
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id]);

  const handleDownloadExistingExport = async (artifact: TenantExportArtifact) => {
    if (!token || artifact.state !== "COMPLETED") return;
    setExporting(true);
    setErrorState(null);
    try {
      const link = await mintExportDownloadLink(token, artifact.id);
      const bundleText = await downloadSignedExportBundle(token, artifact.id, link.token);
      if (typeof window !== "undefined") {
        const blob = new Blob([bundleText], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `abate-export-${artifact.exportType.toLowerCase()}-${artifact.id.slice(0, 8)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setStatusMsg(`Downloaded signed export ${artifact.id.slice(0, 8)} (SHA-256: ${artifact.sha256.slice(0, 16)}...).`);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorState({ message: err.message, requestId: err.requestId });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : "Failed to download signed export.",
          requestId: "export-download-error"
        });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleQueueExportJob = async () => {
    if (!token) return;
    setExporting(true);
    setErrorState(null);
    try {
      const queued = await createTenantExport(token, "AUDIT_LOG", undefined, { async: true });
      setStatusMsg(`Queued background export job ${queued.jobId.slice(0, 8)} (${queued.state}).`);
      await loadExports();
      setTimeout(() => {
        void loadExports();
      }, 300);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorState({ message: err.message, requestId: err.requestId });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : "Failed to queue export job.",
          requestId: "export-queue-error"
        });
      }
    } finally {
      setExporting(false);
    }
  };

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
      await loadExports();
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
    <div className="tab-pane ds-stack">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Append-Only Audit Trail"
          description="Every state mutation records an immutable audit log entry in the identical database transaction as the business change."
          badge={<Badge tone="aubergine">APPEND-ONLY DB ROLE</Badge>}
        />

        <div className="callout-info" style={{ marginTop: "1rem" }}>
          <strong>Database Role Hardening:</strong> In migration <code>0011_reliability.sql</code>, the application role is explicitly revoked from updating or deleting rows:
          <pre className="inline-code">REVOKE UPDATE, DELETE ON audit_event FROM abate_app;</pre>
          Audit records can never be mutated, backdated, or purged by the application runtime.
        </div>

        <div className="table-header-bar" style={{ marginTop: "1rem" }}>
          <h4>Tenant Audit Records ({rows.length} Loaded{hasMore ? "+" : ""})</h4>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {token && (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleExportAuditBundle()}
                  disabled={exporting}
                >
                  <DownloadIcon size={14} />
                  <span>{exporting ? "Exporting..." : "Export Signed Audit Bundle"}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleQueueExportJob()}
                  disabled={exporting}
                >
                  Queue Async Export Job
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadPage({ append: false, cursor: null })}
              disabled={refreshing}
            >
              <RefreshCwIcon size={14} />
              <span>{refreshing ? "Refreshing..." : "Refresh Log"}</span>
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

        {token && (
          <section aria-labelledby="tenant-exports-heading" style={{ marginTop: "1.5rem" }}>
            <div className="table-header-bar">
              <h4 id="tenant-exports-heading">Tenant Data Export Jobs ({exportsList.length})</h4>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void loadExports()}
                disabled={loadingExports}
              >
                <RefreshCwIcon size={14} />
                <span>{loadingExports ? "Refreshing..." : "Refresh Exports"}</span>
              </button>
            </div>
            <DataTable
              caption="Content-Addressed Tenant Export Jobs"
              rows={exportsList}
              getRowKey={(ex) => ex.id}
              state={
                loadingExports && exportsList.length === 0
                  ? { kind: "loading", message: "Loading tenant export jobs..." }
                  : exportsList.length === 0
                    ? { kind: "empty", reason: "No tenant export jobs recorded yet." }
                    : { kind: "ok" }
              }
              defaultSortKey="createdAt"
              defaultSortDir="desc"
              columns={[
                {
                  key: "exportType",
                  header: "Export Type",
                  sortValue: (ex) => ex.exportType,
                  render: (ex) => <span className="command-pill">{ex.exportType}</span>
                },
                {
                  key: "state",
                  header: "Job State",
                  sortValue: (ex) => ex.state,
                  render: (ex) => (
                    <span className={`badge ${ex.state === "COMPLETED" ? "badge-success" : ex.state === "FAILED" ? "badge-coral" : "badge-dark"}`}>
                      {ex.state}
                    </span>
                  )
                },
                {
                  key: "sha256",
                  header: "SHA-256 Digest",
                  className: "monospace text-sm",
                  render: (ex) => <>{ex.sha256 ? `${ex.sha256.slice(0, 16)}...` : "Pending"}</>
                },
                {
                  key: "createdAt",
                  header: "Created At",
                  className: "text-sm",
                  sortValue: (ex) => Date.parse(ex.createdAt) || 0,
                  render: (ex) => <>{formatTenantDateTime(ex.createdAt, displayTimezone)}</>
                },
                {
                  key: "expiresAt",
                  header: "Expires At",
                  className: "text-sm",
                  render: (ex) => <>{formatTenantDateTime(ex.expiresAt, displayTimezone)}</>
                },
                {
                  key: "actions",
                  header: "Download",
                  render: (ex) =>
                    ex.state === "COMPLETED" ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={exporting}
                        onClick={() => void handleDownloadExistingExport(ex)}
                      >
                        Download
                      </button>
                    ) : (
                      <span className="text-muted text-sm">{ex.errorCode || ex.state}</span>
                    )
                }
              ] as DataTableColumn<TenantExportArtifact>[]}
            />
          </section>
        )}
      </Card>
    </div>
  );
}
