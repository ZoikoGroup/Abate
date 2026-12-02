// frontend/src/components/TenantSelectScreen.tsx
// Accessible multi-tenant workspace chooser (auto-skips for single tenant; safe access-denied for zero tenants).
import { useState, type FormEvent } from "react";
import type { AuthTenantChoice } from "../api/client";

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
    <main className="main-content" style={{ maxWidth: 700, margin: "2rem auto" }}>
      <section className="card" aria-labelledby="tenant-select-heading">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          <div>
            <h1 id="tenant-select-heading" style={{ color: "#2B1B38", margin: 0 }}>
              Select Tenant Workspace
            </h1>
            <p style={{ margin: "0.35rem 0 0", color: "#2F343A", fontSize: "0.95rem" }}>
              Your identity ({subject || "authenticated principal"}) holds active memberships across multiple isolated workspaces.
              Choose the workspace to bind to this session.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSignOut}>
            Sign Out
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: "1rem" }}>
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "1rem" }}>
          <fieldset style={{ border: "1px solid #D9D2DD", borderRadius: 6, padding: "1rem", margin: 0 }}>
            <legend style={{ fontWeight: 700, color: "#2B1B38", padding: "0 0.4rem" }}>
              Authorized Tenant Workspaces ({tenants.length})
            </legend>
            <div style={{ display: "grid", gap: "0.65rem", marginTop: "0.5rem" }}>
              {tenants.map((t) => {
                const inputId = `tenant-choice-${t.tenantId}`;
                const checked = selectedId === t.tenantId;
                return (
                  <label
                    key={t.tenantId}
                    htmlFor={inputId}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "0.75rem",
                      padding: "0.85rem 1rem",
                      borderRadius: 6,
                      border: checked ? "2px solid #2B1B38" : "1px solid #D9D2DD",
                      background: checked ? "#F5F2F8" : "#FFFFFF",
                      cursor: "pointer"
                    }}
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
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: "#2B1B38" }}>{t.name}</div>
                      <div style={{ fontSize: "0.85rem", color: "#2F343A", marginTop: "0.2rem" }}>
                        Region: <code>{t.region}</code> &bull; State: <strong>{t.state}</strong> &bull; Roles:{" "}
                        <code>{t.roles.join(", ")}</code>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
            <button type="submit" className="btn btn-primary" disabled={loading || !selectedId}>
              {loading ? "Binding Workspace..." : "Continue to Selected Workspace"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
