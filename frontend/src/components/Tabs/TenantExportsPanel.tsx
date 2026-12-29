// frontend/src/components/Tabs/TenantExportsPanel.tsx
// Reusable content-addressed tenant data export job queue & history table (Screens 33 & 38).
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  createTenantExport,
  fetchTenantExports,
  mintExportDownloadLink,
  downloadSignedExportBundle,
  type TenantExportArtifact
} from "../../api/client";
import { DataTable, type DataTableColumn } from "../DataTable";
import { formatTenantDateTime } from "../../utils/datetime";

export interface TenantExportsPanelProps {
  token: string | null;
  tenantKey: string;
  displayTimezone?: string | null;
}

export function TenantExportsPanel({ token, tenantKey, displayTimezone = null }: TenantExportsPanelProps) {
  const [exportsList, setExportsList] = useState<TenantExportArtifact[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadExports = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const page = await fetchTenantExports(token, { limit: 25 });
      setExportsList(page.items);
      setErrorMsg(null);
    } catch {
      // Callers without evidence.export permission leave the panel empty without error noise
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchTenantExports(token, { limit: 25 })
      .then((page) => {
        if (!cancelled) {
          setExportsList(page.items);
          setErrorMsg(null);
        }
      })
      .catch(() => {
        // Ignore when caller lacks evidence.export permission
      });
    return () => {
      cancelled = true;
    };
  }, [token, tenantKey]);

  const handleQueueExport = async (exportType: "AUDIT_LOG" | "EVIDENCE_PACKAGE") => {
    if (!token) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const queued = await createTenantExport(token, exportType, undefined, { async: true });
      setNotice(`Queued ${exportType} export job ${queued.jobId.slice(0, 8)} (${queued.state}).`);
      await loadExports();
      setTimeout(() => {
        void loadExports();
      }, 300);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMsg(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Failed to queue export job.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (artifact: TenantExportArtifact) => {
    if (!token || artifact.state !== "COMPLETED") return;
    setBusy(true);
    setErrorMsg(null);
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
      setNotice(`Downloaded signed export ${artifact.id.slice(0, 8)} (SHA-256: ${artifact.sha256.slice(0, 16)}...).`);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMsg(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Failed to download signed export.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (!token) return null;

  return (
    <div className="ds-card" id="ret-exports">
      <div className="card-header">
        <div>
          <h3>Tenant Data Export Jobs</h3>
          <p className="card-desc">
            Content-addressed, Merkle-verified export bundles queued via background worker jobs and downloaded through short-lived tenant-bound signed links.
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void handleQueueExport("AUDIT_LOG")}
          >
            Queue Audit Log Export
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void handleQueueExport("EVIDENCE_PACKAGE")}
          >
            Queue Evidence Export
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={() => void loadExports()}
          >
            {loading ? "Refreshing..." : "↻ Refresh"}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="feedback-alert alert-error" role="alert" style={{ marginBottom: "0.75rem" }}>
          <p>{errorMsg}</p>
        </div>
      )}
      {notice && !errorMsg && (
        <div className="feedback-alert alert-success" role="status" style={{ marginBottom: "0.75rem" }}>
          <p>{notice}</p>
        </div>
      )}

      <DataTable
        caption="Tenant Data Export Jobs"
        rows={exportsList}
        getRowKey={(ex) => ex.id}
        state={
          loading && exportsList.length === 0
            ? { kind: "loading", message: "Loading export jobs..." }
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
            key: "download",
            header: "Action",
            render: (ex) =>
              ex.state === "COMPLETED" ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => void handleDownload(ex)}
                >
                  Download
                </button>
              ) : (
                <span className="text-muted text-sm">{ex.errorCode || ex.state}</span>
              )
          }
        ] as DataTableColumn<TenantExportArtifact>[]}
      />
    </div>
  );
}
