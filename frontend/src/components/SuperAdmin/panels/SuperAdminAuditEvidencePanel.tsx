// frontend/src/components/SuperAdmin/panels/SuperAdminAuditEvidencePanel.tsx
// Stage 10, Screens 51–52 — Immutable Platform Audit Log & Read-Only Release Dossier Evidence.
import type { FormEvent } from "react";
import type { AdminPlatformAuditEvent } from "../../../api/client";
import { Badge, DataTable, StateView, type DataTableColumn } from "../../ui";

export interface SuperAdminAuditPanelProps {
  auditEvents: AdminPlatformAuditEvent[];
  auditSearch: string;
  onChangeAuditSearch: (v: string) => void;
  auditActionFilter: string;
  onChangeAuditActionFilter: (v: string) => void;
  auditExportJson: string | null;
  busy: boolean;
  formatDate: (iso?: string | null) => string;
  onSearchAudit: (e: FormEvent) => void;
  onExportAudit: (format: "json" | "csv") => void;
}

export function SuperAdminAuditPanel({
  auditEvents,
  auditSearch,
  onChangeAuditSearch,
  auditActionFilter,
  onChangeAuditActionFilter,
  auditExportJson,
  busy,
  formatDate,
  onSearchAudit,
  onExportAudit
}: SuperAdminAuditPanelProps) {
  return (
    <section className="ds-card">
      <h1>Immutable Platform Audit Log</h1>
      <form onSubmit={onSearchAudit} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "end", marginBottom: "1rem" }}>
        <div>
          <label htmlFor="audit-search-q" className="context-label">Search</label>
          <input id="audit-search-q" className="select-control" value={auditSearch} onChange={(e) => onChangeAuditSearch(e.target.value)} placeholder="operator, target, reason, requestId..." />
        </div>
        <div>
          <label htmlFor="audit-search-action" className="context-label">Action Filter</label>
          <input id="audit-search-action" className="select-control" value={auditActionFilter} onChange={(e) => onChangeAuditActionFilter(e.target.value)} placeholder="tenant.suspend..." />
        </div>
        <button type="submit" className="btn btn-secondary" disabled={busy}>Filter</button>
        <button type="button" className="btn btn-secondary" onClick={() => onExportAudit("json")} disabled={busy}>Export JSON (Audited)</button>
        <button type="button" className="btn btn-secondary" onClick={() => onExportAudit("csv")} disabled={busy}>Export CSV (Audited)</button>
      </form>

      {auditExportJson && (
        <pre tabIndex={0} aria-label="Audited platform export output" style={{ background: "#F5F2F8", padding: "0.75rem", borderRadius: 6, maxHeight: 220, overflow: "auto", marginBottom: "1rem" }}>
          {auditExportJson}
        </pre>
      )}

      <DataTable
        caption="Immutable Platform Audit Log"
        rows={auditEvents}
        getRowKey={(a) => String(a.id)}
        state={auditEvents.length === 0 ? { kind: "empty", reason: "No matching platform audit events." } : { kind: "ok" }}
        defaultSortKey="occurred_at"
        defaultSortDir="desc"
        columns={[
          {
            key: "occurred_at",
            header: "Time",
            sortValue: (a) => Date.parse(a.occurred_at) || 0,
            render: (a) => <>{formatDate(a.occurred_at)}</>
          },
          {
            key: "operator",
            header: "Operator",
            sortValue: (a) => a.operator,
            render: (a) => <>{a.operator}</>
          },
          {
            key: "approver",
            header: "Approver",
            sortValue: (a) => a.approver || "",
            render: (a) => <>{a.approver || "—"}</>
          },
          {
            key: "action",
            header: "Action",
            sortValue: (a) => a.action,
            render: (a) => <code>{a.action}</code>
          },
          {
            key: "target",
            header: "Target",
            className: "monospace-badge",
            sortValue: (a) => `${a.target_type}:${a.target_id}`,
            render: (a) => <>{a.target_type}: {a.target_id.slice(0, 18)}</>
          },
          {
            key: "reason",
            header: "Reason",
            render: (a) => <>{a.reason || "—"}</>
          },
          {
            key: "request_id",
            header: "Request ID",
            className: "monospace-badge",
            render: (a) => <>{a.request_id || "—"}</>
          }
        ] as DataTableColumn<AdminPlatformAuditEvent>[]}
      />
    </section>
  );
}

export interface SuperAdminEvidencePanelProps {
  dossier: any;
}

export function SuperAdminEvidencePanel({ dossier }: SuperAdminEvidencePanelProps) {
  return (
    <section className="ds-card">
      <h1>Evidence &amp; Release Dossier Readiness</h1>
      <p className="muted">
        Read-only view. Only the named Release Authority running offline <code>sign-dossier</code> can ratify a release dossier; no admin button may ratify it.
      </p>
      {dossier ? (
        <div>
          <p>
            <strong>Dossier Status:</strong> <Badge tone="neutral">{dossier.status}</Badge> ·{" "}
            <strong>Commit:</strong> <code>{dossier.commitSha || "unknown"}</code>
          </p>
          <p><strong>Checks Passing:</strong> {dossier.totalChecksPassed ?? "—"}</p>
          <pre tabIndex={0} aria-label="Release dossier JSON" style={{ background: "#F5F2F8", padding: "1rem", borderRadius: 6, overflowX: "auto", maxHeight: 420 }}>
            {JSON.stringify(dossier, null, 2)}
          </pre>
        </div>
      ) : (
        <StateView state={{ kind: "empty", reason: "No release dossier artifact loaded." }} />
      )}
    </section>
  );
}
