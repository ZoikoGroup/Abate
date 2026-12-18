// frontend/src/components/Demo/DemoDataManagementPanel.tsx
// Stage E, Screen 55 — Demo Data Management (devTokenEnabled sandbox only).
import { useState } from "react";
import { demoApi } from "./demoApi";
import { PRESET_TENANTS } from "../../api/client";
import { Badge, Card, PageHeader } from "../ui";

export interface DemoDataManagementPanelProps {
  activeOrgName: string;
  activeIdempotencyKey: string;
  onResetLocalDemo: () => void;
}

export function DemoDataManagementPanel({
  activeOrgName,
  activeIdempotencyKey,
  onResetLocalDemo
}: DemoDataManagementPanelProps) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [healthJson, setHealthJson] = useState<string | null>(null);
  const [tenantSummary, setTenantSummary] = useState<Array<{ tenantName: string; orgCount: number; status: number }>>([]);

  const handleCheckHealth = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await demoApi("/api/health", { method: "GET" });
      const ok = res.status >= 200 && res.status < 300;
      setHealthJson(JSON.stringify(res.body, null, 2));
      setStatusMsg({
        kind: ok ? "success" : "error",
        text: ok
          ? `Backend healthy (HTTP ${res.status}, ${res.ms} ms).`
          : `Backend health check returned HTTP ${res.status}.`
      });
    } catch (err: unknown) {
      setStatusMsg({ kind: "error", text: err instanceof Error ? err.message : "Health check failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleInspectTenants = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const rows: Array<{ tenantName: string; orgCount: number; status: number }> = [];
      for (const preset of PRESET_TENANTS) {
        const tokRes = await demoApi("/api/v2/auth/token", {
          method: "POST",
          body: { tenantId: preset.id, subject: preset.subject, role: "RISK_OWNER" }
        });
        const tok = (tokRes.body as { token?: string })?.token;
        if (!tok) {
          rows.push({ tenantName: preset.name, orgCount: 0, status: tokRes.status });
          continue;
        }
        const orgRes = await demoApi("/api/v2/organizations", { method: "GET", token: tok });
        const count = Array.isArray(orgRes.body) ? orgRes.body.length : (orgRes.body?.items?.length ?? 0);
        rows.push({ tenantName: preset.name, orgCount: count, status: orgRes.status });
      }
      setTenantSummary(rows);
      setStatusMsg({
        kind: "success",
        text: `Inspected ${rows.length} seeded demo tenants under isolated RLS tokens.`
      });
    } catch (err: unknown) {
      setStatusMsg({ kind: "error", text: err instanceof Error ? err.message : "Tenant inspection failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleDrainOutbox = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const tokRes = await demoApi("/api/v2/auth/token", {
        method: "POST",
        body: {
          tenantId: PRESET_TENANTS[0].id,
          subject: PRESET_TENANTS[0].subject,
          role: "RISK_OWNER"
        }
      });
      const tok = (tokRes.body as { token?: string })?.token;
      if (!tok) throw new Error(`Could not issue dev token (HTTP ${tokRes.status}).`);
      const drainRes = await demoApi("/api/v2/outbox/drain", { method: "POST", token: tok });
      const ok = drainRes.status >= 200 && drainRes.status < 300;
      setStatusMsg({
        kind: ok ? "success" : "error",
        text: ok
          ? `Transactional outbox drained (HTTP ${drainRes.status}, ${drainRes.ms} ms).`
          : `Outbox drain returned HTTP ${drainRes.status}.`
      });
    } catch (err: unknown) {
      setStatusMsg({ kind: "error", text: err instanceof Error ? err.message : "Outbox drain failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "1.25rem", maxWidth: "1100px", margin: "0 auto" }} className="ds-stack">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Demo Data Management (Sandbox Only)"
          description="Manage local synthetic demo state, regenerate idempotency keys, inspect seeded tenant isolation, and drain the transactional outbox. Strictly unavailable in production OIDC mode."
          badge={<Badge tone="warning">SYNTHETIC DEMO ENVIRONMENT</Badge>}
        />

        <div className="ds-kpi-grid" style={{ marginTop: "0.85rem" }}>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Preset Tenants</span>
            <span className="ds-kpi-value">{PRESET_TENANTS.length}</span>
            <span className="ds-kpi-meta">Isolated under Forced RLS</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Active Demo Unit</span>
            <span className="ds-kpi-value" style={{ fontSize: "0.95rem" }}>{activeOrgName}</span>
            <span className="ds-kpi-meta">Fresh per demo reset</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Idempotency Key</span>
            <span className="ds-kpi-value monospace" style={{ fontSize: "0.85rem" }}>{activeIdempotencyKey.slice(0, 14)}…</span>
            <span className="ds-kpi-meta">UUIDv4 command key</span>
          </div>
        </div>

        <div className="ds-toolbar-row" style={{ marginTop: "1rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => {
              onResetLocalDemo();
              setStatusMsg({ kind: "success", text: "Demo session state reset and fresh Idempotency-Key generated." });
            }}
          >
            ↺ Reset Demo Session &amp; Keys
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleInspectTenants()}>
            Inspect Seeded Demo Tenants
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleDrainOutbox()}>
            Drain Transactional Outbox
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void handleCheckHealth()}>
            Verify Backend Health
          </button>
        </div>

        {statusMsg && (
          <div
            className={`feedback-alert ${statusMsg.kind === "success" ? "alert-success" : "alert-error"}`}
            role={statusMsg.kind === "success" ? "status" : "alert"}
            style={{ marginTop: "0.85rem" }}
          >
            <strong>{statusMsg.text}</strong>
          </div>
        )}

        {tenantSummary.length > 0 && (
          <div className="table-responsive" style={{ marginTop: "1rem" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Seeded Tenant</th>
                  <th scope="col">Visible Org Units</th>
                  <th scope="col">HTTP Status</th>
                </tr>
              </thead>
              <tbody>
                {tenantSummary.map((row) => (
                  <tr key={row.tenantName}>
                    <td><strong>{row.tenantName}</strong></td>
                    <td className="monospace">{row.orgCount}</td>
                    <td><Badge tone={row.status === 200 ? "success" : "danger"}>{row.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {healthJson && (
          <pre className="code-block" style={{ marginTop: "1rem", maxHeight: "240px", overflow: "auto" }}>
            {healthJson}
          </pre>
        )}

        <div className="ds-auth-callout" style={{ marginTop: "1rem" }} role="note">
          <strong>Database Re-Seed (CLI):</strong> To re-seed synthetic fixtures on a local PostgreSQL instance, run <code>npm --prefix backend run seed-demo</code>. No destructive reset endpoint is exposed over HTTP.
        </div>
      </Card>
    </div>
  );
}
