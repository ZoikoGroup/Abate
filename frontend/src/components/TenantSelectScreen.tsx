// frontend/src/components/TenantSelectScreen.tsx
// Accessible multi-tenant workspace chooser (auto-skips for single tenant; safe access-denied for zero tenants).
import { useState, type FormEvent } from "react";
import type { AuthTenantChoice } from "../api/client";
import { Badge } from "./ui";

interface TenantSelectScreenProps {
  subject: string | null;
  tenants: AuthTenantChoice[];
  currentTenantId?: string | null;
  loading: boolean;
  error: string | null;
  onSelectTenant: (tenantId: string) => Promise<void>;
  onSignOut: () => void;
}

export function TenantSelectScreen({
  subject,
  tenants,
  currentTenantId,
  loading,
  error,
  onSelectTenant,
  onSignOut
}: TenantSelectScreenProps) {
  const [selectedId, setSelectedId] = useState<string>(
    () => (currentTenantId && tenants.some((t) => t.tenantId === currentTenantId) ? currentTenantId : tenants[0]?.tenantId || "")
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    await onSelectTenant(selectedId);
  };

  return (
    <main className="auth-page-wrapper" id="content">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Workspace Isolation Guarantees">
          <div>
            <span className="auth-aside-eyebrow">TENANT ISOLATION</span>
            <h2 className="auth-aside-title">Choose your isolated workspace</h2>
            <p className="auth-aside-lead">
              Your session binds strictly to one tenant at a time. Every database query executes under transaction-local Row-Level Security.
            </p>
          </div>
          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>Explicit Tenant Binding</strong>
              <span>Switching workspaces re-binds your session context and reloads only authorized role permissions.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Zero Cross-Tenant Leakage</strong>
              <span>Records, cohorts, and audit logs remain strictly partitioned per organization and region.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Effective-Dated Roles</strong>
              <span>Only active memberships for your selected workspace govern navigation and actions.</span>
            </li>
          </ul>
          <div className="auth-aside-footer">
            <span>Signed in as {subject || "authenticated principal"}</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="tenant-select-heading">
          <div className="ds-auth-header-row">
            <div>
              <h1 id="tenant-select-heading" className="ds-auth-heading">
                Select Tenant Workspace
              </h1>
              <p className="ds-auth-lead">
                Your identity ({subject || "authenticated principal"}) holds active memberships across multiple isolated workspaces.
                Choose the workspace to bind to this session.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onSignOut}>
              Sign Out
            </button>
          </div>

          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "1rem" }}>
            <fieldset className="ds-auth-fieldset">
              <legend className="ds-auth-legend">
                Authorized Tenant Workspaces ({tenants.length})
              </legend>
              <div className="ds-tenant-choice-list">
                {tenants.map((t) => {
                  const inputId = `tenant-choice-${t.tenantId}`;
                  const checked = selectedId === t.tenantId;
                  return (
                    <label
                      key={t.tenantId}
                      htmlFor={inputId}
                      className={`ds-tenant-choice${checked ? " ds-tenant-choice--selected" : ""}`}
                    >
                      <input
                        id={inputId}
                        type="radio"
                        name="tenantWorkspaceChoice"
                        value={t.tenantId}
                        checked={checked}
                        onChange={() => setSelectedId(t.tenantId)}
                        style={{ marginTop: "0.2rem" }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="ds-tenant-choice-name">{t.name}</div>
                        <div className="ds-tenant-choice-meta">
                          <span>Region: <code>{t.region}</code></span>
                          <Badge tone={t.state === "ACTIVE" ? "success" : "warning"}>{t.state}</Badge>
                          <span>Roles: <code>{t.roles.join(", ")}</code></span>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="ds-auth-actions ds-auth-actions--end">
              <button type="submit" className="btn btn-primary" disabled={loading || !selectedId}>
                {loading ? "Binding Workspace..." : "Continue to Selected Workspace"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
