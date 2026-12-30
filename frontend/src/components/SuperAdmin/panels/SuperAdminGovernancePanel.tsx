// frontend/src/components/SuperAdmin/panels/SuperAdminGovernancePanel.tsx
// Stage 10, Screens 46–48 — Sector Packs, Feature Flags, Commercial Entitlements & Per-Tenant AI Quota Controls.
import type { FormEvent } from "react";
import type {
  AdminAiQuotaRecord,
  AdminEntitlementRecord,
  AdminFeatureFlagRecord,
  AdminGovernancePack,
  AdminTenantRecord
} from "../../../api/client";
import { Badge } from "../../ui";

export interface SuperAdminGovernanceSectionProps {
  governancePacks: AdminGovernancePack[];
  featureFlags: AdminFeatureFlagRecord[];
  tenants: AdminTenantRecord[];
  flagTenantId: string;
  onChangeFlagTenantId: (v: string) => void;
  flagName: "planeBOutcomes" | "aiWorkDesign" | "aiProposals";
  onChangeFlagName: (v: "planeBOutcomes" | "aiWorkDesign" | "aiProposals") => void;
  flagEnabled: boolean;
  onChangeFlagEnabled: (v: boolean) => void;
  flagReason: string;
  onChangeFlagReason: (v: string) => void;
  busy: boolean;
  formatDate: (iso?: string | null) => string;
  onToggleFeatureFlag: (e: FormEvent) => void;
}

export function SuperAdminGovernanceSection({
  governancePacks,
  featureFlags,
  tenants,
  flagTenantId,
  onChangeFlagTenantId,
  flagName,
  onChangeFlagName,
  flagEnabled,
  onChangeFlagEnabled,
  flagReason,
  onChangeFlagReason,
  busy,
  formatDate,
  onToggleFeatureFlag
}: SuperAdminGovernanceSectionProps) {
  return (
    <section className="ds-card">
      <h1>Governance Packs &amp; Feature Flags</h1>
      <h2>Registered Sector &amp; Jurisdiction Packs</h2>
      <div className="ds-table-wrap" style={{ marginBottom: "1.5rem" }}>
      <table className="ds-table">
        <thead>
          <tr>
            <th scope="col">Sector Key</th>
            <th scope="col">Display Name</th>
            <th scope="col">Status</th>
            <th scope="col">Can Enable?</th>
            <th scope="col">Restrictions</th>
          </tr>
        </thead>
        <tbody>
          {governancePacks.map((p) => (
            <tr key={p.sectorKey}>
              <td><code>{p.sectorKey}</code></td>
              <td>{p.displayName}</td>
              <td>
                <Badge tone={p.enableable ? "success" : "neutral"}>
                  {p.statusLabel || (p.enableable ? p.status : "preview, not enabled")}
                </Badge>
              </td>
              <td>{p.enableable ? "Yes (Four-Eyes for Launched)" : "No — preview, not enabled"}</td>
              <td>{p.restrictions.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <h2>Feature Flags (All Defaults Off · Four-Eyes Required to Enable)</h2>
      <form onSubmit={onToggleFeatureFlag} style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr 1fr 2fr auto", gap: "0.75rem", alignItems: "end", marginBottom: "1rem" }}>
        <div>
          <label htmlFor="ff-tenant" className="context-label">Tenant Scope</label>
          <select id="ff-tenant" className="select-control" style={{ width: "100%" }} value={flagTenantId} onChange={(e) => onChangeFlagTenantId(e.target.value)}>
            <option value="" disabled>Select a tenant</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ff-name" className="context-label">Flag</label>
          <select id="ff-name" className="select-control" style={{ width: "100%" }} value={flagName} onChange={(e) => onChangeFlagName(e.target.value as "planeBOutcomes" | "aiWorkDesign" | "aiProposals")}>
            <option value="planeBOutcomes">planeBOutcomes</option>
            <option value="aiWorkDesign">aiWorkDesign</option>
            <option value="aiProposals">aiProposals</option>
          </select>
        </div>
        <div>
          <label htmlFor="ff-enabled" className="context-label">State</label>
          <select id="ff-enabled" className="select-control" style={{ width: "100%" }} value={String(flagEnabled)} onChange={(e) => onChangeFlagEnabled(e.target.value === "true")}>
            <option value="true">Enable (Four-Eyes)</option>
            <option value="false">Disable (Immediate)</option>
          </select>
        </div>
        <div>
          <label htmlFor="ff-reason" className="context-label">Mandatory Reason</label>
          <input id="ff-reason" className="select-control" style={{ width: "100%" }} value={flagReason} onChange={(e) => onChangeFlagReason(e.target.value)} minLength={5} required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !flagTenantId}>Submit Flag</button>
      </form>

      <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th scope="col">Scope</th>
            <th scope="col">Flag</th>
            <th scope="col">Enabled</th>
            <th scope="col">Changed By</th>
            <th scope="col">Changed At</th>
          </tr>
        </thead>
        <tbody>
          {featureFlags.map((f, i) => (
            <tr key={`${f.tenant_id ?? "global"}-${f.flag}-${i}`}>
              <td className="monospace-badge">{f.tenant_id ?? "GLOBAL"}</td>
              <td><code>{f.flag}</code></td>
              <td><Badge tone={f.enabled ? "success" : "neutral"}>{f.enabled ? "ENABLED" : "OFF"}</Badge></td>
              <td>{f.changed_by || "—"}</td>
              <td>{formatDate(f.changed_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}

export interface SuperAdminEntitlementsSectionProps {
  tenants: AdminTenantRecord[];
  entitlements: AdminEntitlementRecord[];
  aiQuotas: AdminAiQuotaRecord[];
  entTenantId: string;
  onChangeEntTenantId: (v: string) => void;
  entFeatureKey: string;
  onChangeEntFeatureKey: (v: string) => void;
  entEnabled: boolean;
  onChangeEntEnabled: (v: boolean) => void;
  entReason: string;
  onChangeEntReason: (v: string) => void;
  entNotes: string;
  onChangeEntNotes: (v: string) => void;
  quotaEdits: Record<string, string>;
  onChangeQuotaEdit: (tenantId: string, value: string) => void;
  busy: boolean;
  onSaveEntitlement: (e: FormEvent) => void;
  onRequestUpdateQuota: (record: AdminAiQuotaRecord, nextVal: number) => void;
}

export function SuperAdminEntitlementsSection({
  tenants,
  entitlements,
  aiQuotas,
  entTenantId,
  onChangeEntTenantId,
  entFeatureKey,
  onChangeEntFeatureKey,
  entEnabled,
  onChangeEntEnabled,
  entReason,
  onChangeEntReason,
  entNotes,
  onChangeEntNotes,
  quotaEdits,
  onChangeQuotaEdit,
  busy,
  onSaveEntitlement,
  onRequestUpdateQuota
}: SuperAdminEntitlementsSectionProps) {
  return (
    <section className="ds-card">
      <h1>Commercial Entitlements &amp; AI Quota Controls</h1>
      <p className="muted">Entitlement AND Policy dual gate. Entitlements never accept or alter privacy-floor settings.</p>

      <form onSubmit={onSaveEntitlement} style={{ display: "grid", gridTemplateColumns: "1.5fr 1.2fr 0.8fr 1.5fr auto", gap: "0.75rem", alignItems: "end", marginBottom: "1.25rem" }}>
        <div>
          <label htmlFor="ent-tenant" className="context-label">Tenant</label>
          <select id="ent-tenant" className="select-control" style={{ width: "100%" }} value={entTenantId} onChange={(e) => onChangeEntTenantId(e.target.value)}>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ent-key" className="context-label">Feature Key</label>
          <input id="ent-key" className="select-control" style={{ width: "100%" }} value={entFeatureKey} onChange={(e) => onChangeEntFeatureKey(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="ent-enabled" className="context-label">Enabled</label>
          <select id="ent-enabled" className="select-control" style={{ width: "100%" }} value={String(entEnabled)} onChange={(e) => onChangeEntEnabled(e.target.value === "true")}>
            <option value="true">Enabled</option>
            <option value="false">Disabled</option>
          </select>
        </div>
        <div>
          <label htmlFor="ent-reason" className="context-label">Audit Reason</label>
          <input id="ent-reason" className="select-control" style={{ width: "100%" }} value={entReason} onChange={(e) => onChangeEntReason(e.target.value)} placeholder="Contract tier update..." minLength={5} required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>Set Entitlement</button>
      </form>

      <div style={{ marginBottom: "1rem" }}>
        <label htmlFor="ent-notes" className="context-label">Optional Commercial Note: </label>
        <input id="ent-notes" className="select-control" value={entNotes} onChange={(e) => onChangeEntNotes(e.target.value)} placeholder="Commercial order reference" style={{ width: 320 }} />
      </div>

      <div className="ds-table-wrap" style={{ marginBottom: "1.5rem" }}>
      <table className="ds-table">
        <thead>
          <tr>
            <th scope="col">Tenant</th>
            <th scope="col">Feature Key</th>
            <th scope="col">Enabled</th>
            <th scope="col">Version</th>
            <th scope="col">Updated By</th>
          </tr>
        </thead>
        <tbody>
          {entitlements.length === 0 ? (
            <tr><td colSpan={5} className="muted">No custom platform entitlements overridden yet.</td></tr>
          ) : (
            entitlements.map((e) => (
              <tr key={`${e.tenantId}:${e.featureKey}`}>
                <td className="monospace-badge">{e.tenantId.slice(0, 8)}...</td>
                <td><code>{e.featureKey}</code></td>
                <td><Badge tone={e.enabled ? "success" : "neutral"}>{e.enabled ? "ENABLED" : "OFF"}</Badge></td>
                <td>v{e.version}</td>
                <td>{e.updatedBy || "—"}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      </div>

      <h2>Per-Tenant AI Monthly Quota Caps (Minor Units)</h2>
      <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th scope="col">Tenant</th>
            <th scope="col">State</th>
            <th scope="col">Current Cap</th>
            <th scope="col">New Cap</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {aiQuotas.map((q) => (
            <tr key={q.tenantId}>
              <td><strong>{q.tenantName}</strong></td>
              <td>{q.tenantState}</td>
              <td className="monospace-badge">{q.monthlyBudgetMinor} (v{q.version})</td>
              <td>
                <input
                  type="number"
                  aria-label={`Monthly AI budget cap for ${q.tenantName}`}
                  className="select-control"
                  value={quotaEdits[q.tenantId] ?? String(q.monthlyBudgetMinor)}
                  onChange={(e) => onChangeQuotaEdit(q.tenantId, e.target.value)}
                  min={0}
                  style={{ width: 130 }}
                />
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onRequestUpdateQuota(q, Number(quotaEdits[q.tenantId] ?? q.monthlyBudgetMinor))}
                  disabled={busy}
                >
                  Update Quota
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
