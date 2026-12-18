// frontend/src/components/Tabs/tenant-admin/TenantAdminAuditUsagePanel.tsx
// Stage 10, Screens 36 & 38 — Own Tenant Audit Log & Usage / AI Quotas / Connector Freshness.
import type { FormEvent } from "react";
import type { AuditEvent, TenantUsageOverview } from "../../../api/client";
import { Badge, StateView } from "../../ui";

export interface TenantAdminAuditPanelProps {
  auditItems: AuditEvent[];
  auditQuery: string;
  onChangeAuditQuery: (v: string) => void;
  auditCommand: string;
  onChangeAuditCommand: (v: string) => void;
  busy: boolean;
  formatDate: (iso?: string | null) => string;
  onSearchAudit: (e: FormEvent) => void;
}

export function TenantAdminAuditPanel({
  auditItems,
  auditQuery,
  onChangeAuditQuery,
  auditCommand,
  onChangeAuditCommand,
  busy,
  formatDate,
  onSearchAudit
}: TenantAdminAuditPanelProps) {
  return (
    <section>
      <h3>Own Tenant Audit Log (Strictly Tenant-Scoped)</h3>
      <form onSubmit={onSearchAudit} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "end", marginBottom: "1rem" }}>
        <div>
          <label htmlFor="ta-audit-q" className="context-label">Search</label>
          <input
            id="ta-audit-q"
            className="select-control"
            value={auditQuery}
            onChange={(e) => onChangeAuditQuery(e.target.value)}
            placeholder="command, resource, evidence..."
          />
        </div>
        <div>
          <label htmlFor="ta-audit-cmd" className="context-label">Command Filter</label>
          <input
            id="ta-audit-cmd"
            className="select-control"
            value={auditCommand}
            onChange={(e) => onChangeAuditCommand(e.target.value)}
            placeholder="tenant.membership..."
          />
        </div>
        <button type="submit" className="btn btn-secondary" disabled={busy}>Search Own Audit</button>
      </form>

      <StateView state={auditItems.length === 0 ? { kind: "empty", reason: "No matching audit records for this tenant." } : { kind: "ok" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Occurred</th>
              <th scope="col">Command</th>
              <th scope="col">Resource</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {auditItems.map((e) => (
              <tr key={e.id}>
                <td className="monospace-badge">#{e.id}</td>
                <td>{formatDate(e.occurred_at)}</td>
                <td><code>{e.command}</code></td>
                <td className="monospace-badge">{e.resource_type} / {e.resource_id.slice(0, 8)}...</td>
                <td><Badge tone="success">{e.result}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </StateView>
    </section>
  );
}

export interface TenantAdminUsagePanelProps {
  usage: TenantUsageOverview | null;
  formatDate: (iso?: string | null) => string;
}

export function TenantAdminUsagePanel({ usage, formatDate }: TenantAdminUsagePanelProps) {
  return (
    <section>
      <h3>Tenant Usage, AI Quota &amp; Connector Freshness</h3>
      {usage ? (
        <>
          <div className="ds-kpi-grid" style={{ marginBottom: "1rem" }}>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">AI Monthly Budget Cap</span>
              <span className="ds-kpi-value">{usage.aiQuota.totalBudgetMinor}</span>
              <span className="ds-kpi-meta">Spent: {usage.aiQuota.totalSpentMinor} · Remaining: {usage.aiQuota.totalRemainingMinor}</span>
            </div>
            <div className={`ds-kpi-card${usage.aiQuota.allAiDisabled ? " ds-kpi-card--coral" : ""}`}>
              <span className="ds-kpi-label">AI Kill Switch</span>
              <span className="ds-kpi-value">{usage.aiQuota.allAiDisabled ? "PAUSED" : "NORMAL"}</span>
              <span className="ds-kpi-meta">Reset: {formatDate(usage.aiQuota.resetAt)}</span>
            </div>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Connections</span>
              <span className="ds-kpi-value">{usage.connections.length}</span>
              <span className="ds-kpi-meta">{usage.connections.filter((c) => c.health === "FRESH").length} fresh</span>
            </div>
          </div>

          <h4>Connector Freshness</h4>
          <table className="data-table" style={{ marginBottom: "1rem" }}>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">State</th>
                <th scope="col">Health</th>
                <th scope="col">Last Sync</th>
              </tr>
            </thead>
            <tbody>
              {usage.connections.map((c) => (
                <tr key={c.id}>
                  <td>{c.source}</td>
                  <td>{c.state}</td>
                  <td><Badge tone={c.health === "FRESH" ? "success" : "neutral"}>{c.health}</Badge></td>
                  <td>{formatDate(c.lastSuccessAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h4>Platform Entitlement Overrides</h4>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Feature Key</th>
                <th scope="col">Enabled</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {usage.platformEntitlements.length === 0 ? (
                <tr><td colSpan={3} className="muted">Using standard tenant tier entitlements.</td></tr>
              ) : (
                usage.platformEntitlements.map((e) => (
                  <tr key={e.featureKey}>
                    <td><code>{e.featureKey}</code></td>
                    <td>{e.enabled ? "ENABLED" : "OFF"}</td>
                    <td>{e.notes || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </>
      ) : (
        <StateView state={{ kind: "empty", reason: "Usage summary unavailable." }} />
      )}
    </section>
  );
}
