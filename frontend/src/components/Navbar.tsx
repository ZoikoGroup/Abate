// frontend/src/components/Navbar.tsx
import { useEffect, useState } from "react";
import { PRESET_TENANTS, type SystemHealth, type TenantWorkspaceItem } from "../api/client";
import { NotificationCenter } from "./NotificationCenter";

interface NavbarProps {
  currentTenantId: string;
  onSelectTenant: (tenantId: string) => void;
  currentRole: string;
  onSelectRole: (role: string) => void;
  health: SystemHealth | null;
  onRefresh: () => void;
  loading: boolean;
  onOpenDemo?: () => void;
  onOpenSuperAdmin?: () => void;
  devTokenEnabled?: boolean;
  authenticatedSubject?: string | null;
  onSignOut?: () => void;
  onSignOutEverywhere?: () => void;
  availableTenants?: TenantWorkspaceItem[];
  activeTenantName?: string | null;
  token?: string | null;
  displayTimezone?: string | null;
  onNavigatePath?: (path: string) => void;
  authPageMode?: boolean;
  environmentLabel?: "DEMO" | "STAGING" | null;
  sessionExpiresAt?: string | null;
  sessionExpiredMessage?: string | null;
}

export function Navbar({
  currentTenantId,
  onSelectTenant,
  currentRole,
  onSelectRole,
  health,
  onRefresh,
  loading,
  onOpenDemo,
  onOpenSuperAdmin,
  devTokenEnabled = true,
  authenticatedSubject = null,
  onSignOut,
  onSignOutEverywhere,
  availableTenants = [],
  activeTenantName = null,
  token = null,
  displayTimezone = null,
  onNavigatePath,
  authPageMode = false,
  environmentLabel = null,
  sessionExpiresAt = null,
  sessionExpiredMessage = null
}: NavbarProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!sessionExpiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [sessionExpiresAt]);

  const remainingMin = sessionExpiresAt
    ? Math.max(0, Math.floor((Date.parse(sessionExpiresAt) - nowMs) / 60_000))
    : null;
  const currentTenant = PRESET_TENANTS.find(t => t.id === currentTenantId) || PRESET_TENANTS[0];
  const tenantOptions = availableTenants.length > 0
    ? availableTenants.map((t) => ({ id: t.id, name: t.name, region: t.region }))
    : PRESET_TENANTS.map((t) => ({ id: t.id, name: t.name, region: t.region }));
  // A tenant created through onboarding is not one of the demo presets. Without an entry for it the <select>
  // silently falls back to its first option and shows the wrong tenant, so add the active tenant explicitly.
  if (currentTenantId && !tenantOptions.some((t) => t.id === currentTenantId)) {
    tenantOptions.unshift({ id: currentTenantId, name: activeTenantName || currentTenantId, region: "" });
  }
  const isPresetTenant = PRESET_TENANTS.some((t) => t.id === currentTenantId);
  const principalLabel = authenticatedSubject || (isPresetTenant ? currentTenant.subject : "Not signed in");

  return (
    <header className="app-header">
      {environmentLabel === "DEMO" && (
        <div className="env-ribbon env-ribbon-demo" role="status">
          <strong>DEMO</strong> — Synthetic demo data. Not customer data.
        </div>
      )}
      {environmentLabel === "STAGING" && (
        <div className="env-ribbon env-ribbon-staging" role="status">
          <strong>STAGING</strong> — Pre-release verification environment.
        </div>
      )}
      {sessionExpiredMessage && (
        <div className="env-ribbon env-ribbon-alert" role="alert">
          {sessionExpiredMessage}
        </div>
      )}
      <div className="header-top">
        <div className="brand-group">
          <div className="brand-logo">
            <span className="logo-symbol">Ω</span>
          </div>
          <div>
            <div className="brand-title">ZOIKO ABATE</div>
            <div className="brand-subtitle">Workplace Psychosocial-Risk & Design Infrastructure</div>
          </div>
          <div className="mission-pill" title="Core Constitutional Philosophy">
            <span>Change the work. Not the worker.</span>
          </div>
        </div>

        <div className="header-status">
          {devTokenEnabled && onOpenDemo && (
            <button
              type="button"
              className="btn btn-primary btn-sm demo-launch-btn"
              onClick={onOpenDemo}
              aria-label="Launch Guided Live Demo Console"
              style={{ backgroundColor: "#A83828", color: "#FFFFFF", fontWeight: "bold" }}
            >
              ✨ Live Demo Console
            </button>
          )}
          {devTokenEnabled && onOpenSuperAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenSuperAdmin}
              aria-label="Open Super Admin Console"
              style={{ borderColor: "#2B1B38", color: "#2B1B38", fontWeight: 600 }}
            >
              🛡️ Super Admin
            </button>
          )}
          {authenticatedSubject && onSignOut && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onSignOut}
              aria-label={devTokenEnabled ? "Sign out of session" : "Sign out of OIDC session"}
            >
              Sign Out
            </button>
          )}
          {authenticatedSubject && onSignOutEverywhere && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onSignOutEverywhere}
              aria-label="End all active sessions across devices"
            >
              End All Sessions
            </button>
          )}
          {remainingMin !== null && authenticatedSubject && (
            <span className="monospace-badge" title={`Session expires at ${sessionExpiresAt}`} aria-label={`Session expires in ${remainingMin} minutes`}>
              Session: {remainingMin}m
            </span>
          )}
          <NotificationCenter
            token={token}
            displayTimezone={displayTimezone}
            onNavigatePath={onNavigatePath}
          />
          <div className={`health-indicator ${health ? "online" : "offline"}`}>
            <span className="dot" />
            <span>{health ? `Backend Connected (v${health.version})` : "Backend Disconnected"}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh live data"
          >
            {loading ? "Refreshing..." : "↻ Refresh"}
          </button>
        </div>
      </div>

      {!authPageMode && (
      <div className="header-context-bar">
        {devTokenEnabled ? (
          <>
            <div className="context-item">
              <label htmlFor="tenant-select" className="context-label">Active Tenant Scope:</label>
              <select
                id="tenant-select"
                className="select-control"
                value={currentTenantId}
                onChange={(e) => onSelectTenant(e.target.value)}
              >
                {tenantOptions.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.region ? `${t.name} [${t.region}]` : t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="context-item">
              <label htmlFor="role-select" className="context-label">Effective Domain Role:</label>
              <select
                id="role-select"
                className="select-control"
                value={currentRole}
                onChange={(e) => onSelectRole(e.target.value)}
              >
                <option value="RISK_OWNER">Risk Owner (S05/S07)</option>
                <option value="CONTROL_OWNER">Control Owner</option>
                <option value="REVIEWER">Reviewer</option>
                <option value="EMPLOYER_ADMIN">Employer Admin</option>
              </select>
            </div>

            <div className="context-item context-info">
              <span className="context-label">Principal Identity:</span>
              <span className="monospace-badge">{principalLabel}</span>
            </div>
          </>
        ) : (
          <>
            <div className="context-item context-info">
              <span className="context-label">Active Tenant Scope:</span>
              {availableTenants.length > 1 ? (
                <select
                  id="oidc-tenant-select"
                  className="select-control"
                  value={currentTenantId}
                  onChange={(e) => onSelectTenant(e.target.value)}
                  aria-label="Switch active tenant workspace"
                >
                  {availableTenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} [{t.region}]
                    </option>
                  ))}
                </select>
              ) : (
                <span className="monospace-badge">{activeTenantName || currentTenantId || "Unauthenticated"}</span>
              )}
            </div>
            <div className="context-item context-info">
              <span className="context-label">Effective Domain Role:</span>
              <span className="monospace-badge">{currentRole || "None"}</span>
            </div>
            <div className="context-item context-info">
              <span className="context-label">OIDC Principal:</span>
              <span className="monospace-badge">{authenticatedSubject || "Not signed in"}</span>
            </div>
          </>
        )}
      </div>
      )}
    </header>
  );
}
