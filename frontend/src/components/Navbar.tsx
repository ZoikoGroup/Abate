// frontend/src/components/Navbar.tsx
// Unified Enterprise Application Header:
// - Workspace mode: White sticky top bar containing breadcrumbs, search/jump-to-view,
//   current organization selector, current role indicator, notifications, system status, and user profile menu.
// - Auth page mode: Clean minimal top bar for standalone authentication and onboarding flows.
import React, { useEffect, useRef, useState } from "react";
import { PRESET_TENANTS, type SystemHealth, type TenantWorkspaceItem } from "../api/client";
import { NotificationCenter } from "./NotificationCenter";
import {
  Building2Icon,
  ChevronDownIcon,
  LogOutIcon,
  PlayCircleIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  UserIcon
} from "./ui/Icons";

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
  workspaceStrip?: React.ReactNode;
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
  sessionExpiredMessage = null,
  workspaceStrip
}: NavbarProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sessionExpiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [sessionExpiresAt]);

  useEffect(() => {
    if (!profileOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileOpen(false);
    };
    window.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [profileOpen]);

  const remainingMin = sessionExpiresAt
    ? Math.max(0, Math.floor((Date.parse(sessionExpiresAt) - nowMs) / 60_000))
    : null;
  const currentTenant = PRESET_TENANTS.find((t) => t.id === currentTenantId) || PRESET_TENANTS[0];
  const tenantOptions =
    availableTenants.length > 0
      ? availableTenants.map((t) => ({ id: t.id, name: t.name, region: t.region }))
      : PRESET_TENANTS.map((t) => ({ id: t.id, name: t.name, region: t.region }));
  if (currentTenantId && !tenantOptions.some((t) => t.id === currentTenantId)) {
    tenantOptions.unshift({ id: currentTenantId, name: activeTenantName || currentTenantId, region: "" });
  }
  const isPresetTenant = PRESET_TENANTS.some((t) => t.id === currentTenantId);
  const principalLabel = authenticatedSubject || (isPresetTenant ? currentTenant.subject : "Not signed in");
  const shortSubject = principalLabel.replace(/^auth0\|/i, "");

  const ribbons = (
    <>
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
    </>
  );

  if (authPageMode) {
    return (
      <header className="app-header app-header--auth">
        {ribbons}
        <div className="enterprise-header-bar">
          <div className="brand-group">
            <div className="brand-logo" aria-hidden="true">
              <span className="logo-symbol">A</span>
            </div>
            <div>
              <div className="brand-title">ZOIKO ABATE</div>
              <div className="brand-subtitle">Enterprise Psychosocial-Risk &amp; Work-Design Platform</div>
            </div>
            <div className="mission-pill" title="Core Constitutional Philosophy">
              <span>Change the work. Not the worker.</span>
            </div>
          </div>

          <div className="header-toolbar">
            {devTokenEnabled && onOpenDemo && (
              <button
                type="button"
                className="btn btn-primary btn-sm demo-launch-btn"
                onClick={onOpenDemo}
                aria-label="Launch Guided Live Demo Console"
              >
                <PlayCircleIcon size={15} />
                <span>Live Demo Console</span>
              </button>
            )}
            {devTokenEnabled && onOpenSuperAdmin && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenSuperAdmin}
                aria-label="Open Super Admin Console"
              >
                <ShieldCheckIcon size={15} />
                <span>Super Admin</span>
              </button>
            )}
            {authenticatedSubject && onSignOut && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onSignOut}
                aria-label={devTokenEnabled ? "Sign out of session" : "Sign out of OIDC session"}
              >
                <LogOutIcon size={15} />
                <span>Sign Out</span>
              </button>
            )}
            <div className={`health-indicator ${health ? "online" : "offline"}`}>
              <span className="dot" />
              <span>{health ? `Backend Connected (v${health.version})` : "Backend Disconnected"}</span>
            </div>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="app-header app-header--workspace">
      {ribbons}
      <div className="enterprise-header-bar">
        <div className="enterprise-header-left">
          {workspaceStrip}
        </div>

        <div className="header-toolbar">
          {devTokenEnabled ? (
            <>
              <div className="header-context-field">
                <Building2Icon size={15} className="header-field-icon" />
                <label htmlFor="tenant-select" className="sr-only">Active Tenant Scope:</label>
                <select
                  id="tenant-select"
                  className="header-select"
                  aria-label="Active Tenant Scope:"
                  value={currentTenantId}
                  onChange={(e) => onSelectTenant(e.target.value)}
                >
                  {tenantOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.region ? `${t.name} [${t.region}]` : t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="header-context-field">
                <label htmlFor="role-select" className="sr-only">Effective Domain Role:</label>
                <select
                  id="role-select"
                  className="header-select header-select--role"
                  aria-label="Effective Domain Role:"
                  value={currentRole}
                  onChange={(e) => onSelectRole(e.target.value)}
                >
                  <option value="RISK_OWNER">Risk Owner (S05/S07)</option>
                  <option value="CONTROL_OWNER">Control Owner</option>
                  <option value="REVIEWER">Reviewer</option>
                  <option value="EMPLOYER_ADMIN">Employer Admin</option>
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="header-context-pill">
                <Building2Icon size={14} />
                {availableTenants.length > 1 ? (
                  <select
                    id="oidc-tenant-select"
                    className="header-select"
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
                  <span className="header-org-text">{activeTenantName || currentTenantId || "Workspace"}</span>
                )}
              </div>
              <span className="ds-badge ds-badge--aubergine" title="Current Role">
                {currentRole || "None"}
              </span>
            </>
          )}

          <div className={`health-indicator ${health ? "online" : "offline"}`}>
            <span className="dot" />
            <span>{health ? `Backend Connected (v${health.version})` : "Backend Disconnected"}</span>
          </div>

          <button
            type="button"
            className="header-icon-btn"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh live data"
            title={loading ? "Refreshing..." : "Refresh live data"}
          >
            <RefreshCwIcon size={16} />
          </button>

          <NotificationCenter
            token={token}
            displayTimezone={displayTimezone}
            onNavigatePath={onNavigatePath}
          />

          {devTokenEnabled && onOpenDemo && (
            <button
              type="button"
              className="btn btn-primary btn-sm demo-launch-btn"
              onClick={onOpenDemo}
              aria-label="Launch Guided Live Demo Console"
            >
              <PlayCircleIcon size={15} />
              <span>Demo</span>
            </button>
          )}

          {devTokenEnabled && onOpenSuperAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenSuperAdmin}
              aria-label="Open Super Admin Console"
            >
              <ShieldCheckIcon size={15} />
              <span>Super Admin</span>
            </button>
          )}

          {remainingMin !== null && authenticatedSubject && (
            <span
              className="monospace-badge"
              title={`Session expires at ${sessionExpiresAt}`}
              aria-label={`Session expires in ${remainingMin} minutes`}
            >
              Session: {remainingMin}m
            </span>
          )}

          <div className="header-profile-wrap" ref={profileRef}>
            <button
              type="button"
              className="header-profile-trigger"
              aria-haspopup="menu"
              aria-expanded={profileOpen}
              aria-label="User profile menu"
              onClick={() => setProfileOpen((v) => !v)}
            >
              <UserIcon size={15} />
              <span className="header-profile-subject">{shortSubject}</span>
              <ChevronDownIcon size={14} />
            </button>

            <div
              className="header-popover header-profile-popover"
              role="menu"
              aria-label="Account and session actions"
              style={{ display: profileOpen ? "block" : "none" }}
            >
              <div className="header-profile-summary">
                <div className="header-profile-label">Principal Identity</div>
                <div className="header-profile-value monospace">{principalLabel}</div>
                <div className="header-profile-role-row">
                  <span className="ds-badge ds-badge--aubergine">{currentRole || "Member"}</span>
                  {activeTenantName && <span className="text-xs text-muted">{activeTenantName}</span>}
                </div>
              </div>
              <div className="header-profile-actions">
                {onNavigatePath && (
                  <button
                    type="button"
                    role="menuitem"
                    className="header-menu-item"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigatePath("/app/account");
                    }}
                  >
                    Account &amp; Sessions
                  </button>
                )}
                {authenticatedSubject && onSignOutEverywhere && (
                  <button
                    type="button"
                    role="menuitem"
                    className="header-menu-item header-menu-item--danger"
                    onClick={() => {
                      setProfileOpen(false);
                      onSignOutEverywhere();
                    }}
                    aria-label="End all active sessions across devices"
                  >
                    End All Sessions
                  </button>
                )}
              </div>
            </div>
          </div>

          {authenticatedSubject && onSignOut && (
            <button
              type="button"
              className="btn btn-secondary btn-sm header-signout-btn"
              onClick={onSignOut}
              aria-label={devTokenEnabled ? "Sign out of session" : "Sign out of OIDC session"}
            >
              <LogOutIcon size={15} />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
