// frontend/src/components/SuperAdmin/panels/SuperAdminOverviewPanel.tsx
// Stage 10, Screen 41 — Platform Overview (zero tenant business data).
import type { AdminOverview } from "../../../api/client";
import { Badge, StateView } from "../../ui";

export interface SuperAdminOverviewPanelProps {
  overview: AdminOverview;
  pendingApprovalCount: number;
}

export function SuperAdminOverviewPanel({
  overview,
  pendingApprovalCount
}: SuperAdminOverviewPanelProps) {
  return (
    <section className="ds-card">
      <h1>Platform Overview</h1>
      <div className="ds-kpi-grid" style={{ marginBottom: "1.25rem" }}>
        <div className="ds-kpi-card">
          <span className="ds-kpi-label">Total Tenants</span>
          <span className="ds-kpi-value">{overview.counts.totalTenants}</span>
          <span className="ds-kpi-meta">{overview.counts.activeTenants} active · {overview.counts.suspendedTenants} suspended</span>
        </div>
        <div className={`ds-kpi-card${(overview.counts.pendingApprovals ?? pendingApprovalCount) > 0 ? " ds-kpi-card--warn" : ""}`}>
          <span className="ds-kpi-label">Pending Four-Eyes</span>
          <span className="ds-kpi-value">{overview.counts.pendingApprovals ?? pendingApprovalCount}</span>
          <span className="ds-kpi-meta">Awaiting second approver</span>
        </div>
        <div className="ds-kpi-card">
          <span className="ds-kpi-label">Database &amp; Store</span>
          <span className="ds-kpi-value">{overview.system.databaseOk ? "PostgreSQL" : "In-Memory"}</span>
          <span className="ds-kpi-meta">Store: {overview.system.objectStoreMode} ({overview.system.objectStoreOk ? "OK" : "Degraded"})</span>
        </div>
        <div className="ds-kpi-card">
          <span className="ds-kpi-label">Worker &amp; Outbox</span>
          <span className="ds-kpi-value">{overview.system.workerState}</span>
          <span className="ds-kpi-meta">{overview.counts.pendingOutbox} pending · {overview.counts.deadLetterCount} dead-letter</span>
        </div>
        <div className="ds-kpi-card">
          <span className="ds-kpi-label">Platform Audit Events</span>
          <span className="ds-kpi-value">{overview.counts.platformAuditCount}</span>
          <span className="ds-kpi-meta">Append-only trigger enforced</span>
        </div>
      </div>

      <h2>
        SLO Summary{" "}
        <Badge tone={overview.sloEvidenceState === "MEASURED" ? "success" : "neutral"}>
          {overview.sloEvidenceState === "MEASURED" ? "MEASURED (LIVE PG)" : "ASSUMPTION (LOCAL MEMORY)"}
        </Badge>
      </h2>
      <p className="muted">
        Overall Status: <strong>{overview.slo.overall}</strong> · Requests Observed: {overview.slo.window.requests} · Availability:{" "}
        {overview.slo.availability.ratio !== null ? `${(overview.slo.availability.ratio * 100).toFixed(2)}%` : "N/A"}
      </p>

      <h2>Operational Alerts</h2>
      {overview.alerts.length === 0 ? (
        <StateView state={{ kind: "empty", reason: "No active operational alerts." }} />
      ) : (
        <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Severity</th>
              <th scope="col">State</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {overview.alerts.map((a, idx) => (
              <tr key={a.id ?? idx}>
                <td>{a.id}</td>
                <td>
                  <Badge tone={String(a.severity).toUpperCase() === "CRITICAL" ? "coral" : "neutral"}>
                    {a.severity}
                  </Badge>
                </td>
                <td>{a.state ?? (a.firing ? "FIRING" : "OK")}</td>
                <td>{a.summary ?? a.message ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </section>
  );
}
