// frontend/src/components/LoginScreen.tsx
import { useState, type FormEvent } from "react";
import { PRESET_TENANTS, type OidcConfig, type SystemHealth } from "../api/client";

interface LoginScreenProps {
  portalKind?: "workspace" | "admin";
  devTokenEnabled: boolean;
  oidcConfig: OidcConfig | null;
  health: SystemHealth | null;
  loading: boolean;
  error: string | null;
  sessionExpiredMessage?: string | null;
  onTenantSignIn: (tenantId: string, role: string, subject?: string) => Promise<void>;
  onSuperAdminSignIn: (operator: string) => Promise<void>;
  onStartPkceLogin: () => Promise<void>;
  onExchangeOidcJwt: (jwt: string) => Promise<void>;
  onExchangeSuperAdminJwt?: (jwt: string) => Promise<void>;
  onOpenDemo?: () => void;
  onOpenAcceptInvite?: () => void;
  onOpenRequestDemo?: () => void;
  onOpenRequestAccess?: () => void;
  onOpenRecovery?: () => void;
  onOpenVerifyEmail?: () => void;
}

export function LoginScreen({
  portalKind = "workspace",
  devTokenEnabled,
  oidcConfig,
  health,
  loading,
  error,
  sessionExpiredMessage = null,
  onTenantSignIn,
  onSuperAdminSignIn,
  onStartPkceLogin,
  onExchangeOidcJwt,
  onExchangeSuperAdminJwt,
  onOpenDemo,
  onOpenAcceptInvite,
  onOpenRequestDemo,
  onOpenRequestAccess,
  onOpenRecovery,
  onOpenVerifyEmail
}: LoginScreenProps) {
  const [loginMode, setLoginMode] = useState<"TENANT" | "SUPER_ADMIN">("TENANT");
  const [selectedTenantId, setSelectedTenantId] = useState(PRESET_TENANTS[0].id);
  const [selectedRole, setSelectedRole] = useState("RISK_OWNER");
  const [subjectInput, setSubjectInput] = useState(PRESET_TENANTS[0].subject);
  const [operatorInput, setOperatorInput] = useState("superadmin@zoikoabate.dev");
  const [oidcJwtInput, setOidcJwtInput] = useState("");
  const [showJwt, setShowJwt] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleTenantChange = (id: string) => {
    setSelectedTenantId(id);
    const preset = PRESET_TENANTS.find((t) => t.id === id);
    if (preset) setSubjectInput(preset.subject);
  };

  const handleDevTenantSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    if (!subjectInput.trim()) {
      setValidationError("Principal Subject Identity is required.");
      return;
    }
    await onTenantSignIn(selectedTenantId, selectedRole, subjectInput.trim());
  };

  const handleDevSuperAdminSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    if (!operatorInput.trim()) {
      setValidationError("Platform Super Admin Identity is required.");
      return;
    }
    await onSuperAdminSignIn(operatorInput.trim());
  };

  const handleOidcSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    const raw = oidcJwtInput.trim();
    if (!raw || raw.split(".").length < 3) {
      setValidationError("Enter a valid signed OIDC JWT (three dot-separated segments).");
      return;
    }
    if (loginMode === "SUPER_ADMIN" && onExchangeSuperAdminJwt) {
      await onExchangeSuperAdminJwt(raw);
    } else {
      await onExchangeOidcJwt(raw);
    }
    setOidcJwtInput("");
  };

  const displayError = validationError || error;

  return (
    <main className="auth-page-wrapper" id="content">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Zoiko Abate Architectural Guarantees">
          <div>
            <span className="auth-aside-eyebrow">ZOIKO ABATE ENTERPRISE</span>
            <h2 className="auth-aside-title">Change the work. Not the worker.</h2>
            <p className="auth-aside-lead">
              Organizational work-design and psychosocial-risk assurance infrastructure with database-enforced tenant isolation and cohort-only Privacy Release.
            </p>
          </div>

          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>PostgreSQL Forced RLS Isolation</strong>
              <span>Every tenant query executes under least-privilege non-owner roles with transaction-local tenant context.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Privacy Release Gate (n &ge; 10)</strong>
              <span>Cross-request overlap and residual accounting prevent individual reconstruction across every channel.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Two-Plane Separation (Plane A / Plane B)</strong>
              <span>Performance outcomes can never close, alter, or downgrade a Risk Assurance obligation.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Zero-Impersonation Administration</strong>
              <span>Platform administrators manage lifecycle and governance without ever accessing customer workforce facts.</span>
            </li>
          </ul>

          <div className="auth-aside-footer">
            <span className={`badge ${health ? "badge-success" : "badge-coral"}`}>
              {health ? `API Connected (v${health.version})` : "API Unreachable"}
            </span>
            <span>{devTokenEnabled ? "Local / Synthetic Sandbox" : "OIDC PKCE + HttpOnly Session"}</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="login-heading">
          <div>
            <h1 id="login-heading" style={{ color: "var(--ds-ink-900, #0F172A)", margin: 0, fontSize: "1.5rem" }}>
              {portalKind === "admin"
                ? "Organization Admin Sign In (MFA Required)"
                : devTokenEnabled
                  ? "Sign in to Zoiko Abate"
                  : "Sign in with your Identity Provider"}
            </h1>
            <p style={{ margin: "0.3rem 0 0", color: "var(--muted-text)", fontSize: "0.92rem" }}>
              {portalKind === "admin"
                ? "Administrative and platform operations access requires second-factor authentication (OIDC MFA / step-up)."
                : "Select your portal perimeter to establish an audited, tenant-scoped session."}
            </p>
          </div>

          {sessionExpiredMessage && (
            <div className="auth-session-notice" role="status" aria-live="polite">
              <strong>Session Notice:</strong> {sessionExpiredMessage}
            </div>
          )}

          <div
            className="tabs-navigation"
            role="tablist"
            aria-label="Authentication Portal Mode"
            style={{ marginBottom: "0.25rem", padding: 0, borderBottom: "1px solid var(--ds-ivory-200)" }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={loginMode === "TENANT"}
              className={`tab-button ${loginMode === "TENANT" ? "active" : ""}`}
              onClick={() => {
                setLoginMode("TENANT");
                setValidationError(null);
              }}
            >
              Tenant / Customer Workspace
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={loginMode === "SUPER_ADMIN"}
              className={`tab-button ${loginMode === "SUPER_ADMIN" ? "active" : ""}`}
              onClick={() => {
                setLoginMode("SUPER_ADMIN");
                setValidationError(null);
              }}
            >
              Super Admin / Platform Console
            </button>
          </div>

          {displayError && (
            <div className="error-banner" role="alert" style={{ marginBottom: "0.25rem" }}>
              <span>{displayError}</span>
            </div>
          )}

          {devTokenEnabled ? (
            loginMode === "TENANT" ? (
              <form onSubmit={(e) => void handleDevTenantSubmit(e)} style={{ display: "grid", gap: "0.95rem" }} noValidate>
                <div>
                  <label htmlFor="login-tenant-select" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                    Tenant Workspace
                  </label>
                  <select
                    id="login-tenant-select"
                    className="auth-input"
                    value={selectedTenantId}
                    onChange={(e) => handleTenantChange(e.target.value)}
                  >
                    {PRESET_TENANTS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} [{t.region}]
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="login-role-select" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                    Authorized Domain Role
                  </label>
                  <select
                    id="login-role-select"
                    className="auth-input"
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value)}
                  >
                    <option value="RISK_OWNER">Risk Owner</option>
                    <option value="CONTROL_OWNER">Control Owner</option>
                    <option value="REVIEWER">Reviewer</option>
                    <option value="EMPLOYER_ADMIN">Employer Admin</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="login-subject-input" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                    Principal Subject Identity
                  </label>
                  <input
                    id="login-subject-input"
                    type="text"
                    className="auth-input"
                    value={subjectInput}
                    onChange={(e) => setSubjectInput(e.target.value)}
                    placeholder="user@organization.com"
                    autoComplete="username"
                    aria-invalid={Boolean(validationError && !subjectInput.trim())}
                    required
                  />
                </div>

                <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center", paddingTop: "0.25rem" }}>
                  <button type="submit" className="btn btn-primary" disabled={loading}>
                    {loading ? "Signing in..." : "Sign In to Tenant Workspace"}
                  </button>
                  {onOpenDemo && (
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary"
                      onClick={onOpenDemo}
                    >
                      Launch Guided Live Demo
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <form onSubmit={(e) => void handleDevSuperAdminSubmit(e)} style={{ display: "grid", gap: "0.95rem" }} noValidate>
                <div className="info-banner" style={{ background: "var(--ds-info-bg, #EFF6FF)", borderLeft: "3px solid var(--ds-coral-600, #2563EB)", padding: "0.75rem 1rem", borderRadius: "8px", color: "var(--ds-ink-800, #1E293B)" }}>
                  <strong>Platform Administration:</strong> Platform sign-in requires a second verification step (MFA) through your identity provider. Platform roles manage tenant lifecycle and governance without accessing customer workforce records.
                </div>
                <div>
                  <label htmlFor="login-operator-input" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                    Platform Super Admin Identity
                  </label>
                  <input
                    id="login-operator-input"
                    type="email"
                    className="auth-input"
                    value={operatorInput}
                    onChange={(e) => setOperatorInput(e.target.value)}
                    placeholder="superadmin@zoikoabate.dev"
                    autoComplete="username"
                    aria-invalid={Boolean(validationError && !operatorInput.trim())}
                    required
                  />
                </div>
                <div>
                  <button type="submit" className="btn btn-primary" disabled={loading || !operatorInput.trim()}>
                    {loading ? "Authenticating..." : "Sign In as Super Admin"}
                  </button>
                </div>
              </form>
            )
          ) : (
            <div style={{ display: "grid", gap: "1rem" }}>
              <div style={{ background: "var(--ds-ivory-100, #F6F8FB)", border: "1px solid var(--ds-ivory-200, #E2E8F0)", padding: "0.85rem 1rem", borderRadius: 8, fontSize: "0.88rem", color: "var(--ds-ink-800, #1E293B)" }}>
                Development token issuance is disabled in this environment. Authenticate via OIDC with MFA to establish an HttpOnly, CSRF-protected session.
              </div>

              <div className="ds-mfa-box" role="note">
                <strong>Multi-Factor Authentication (MFA):</strong> MFA and password recovery are delegated strictly to your organization&apos;s Identity Provider.
                Abate stores zero local passwords and verifies OIDC <code>amr</code> and <code>auth_time</code> claims on every session exchange and admin step-up.
              </div>

              {loginMode === "TENANT" && oidcConfig?.authorizationEndpoint && oidcConfig?.clientId && (
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: "100%" }}
                    onClick={() => void onStartPkceLogin()}
                    disabled={loading}
                  >
                    {loading ? "Redirecting to Identity Provider..." : "Continue with OIDC Provider (PKCE)"}
                  </button>
                </div>
              )}

              <form onSubmit={(e) => void handleOidcSubmit(e)} style={{ display: "grid", gap: "0.75rem" }} noValidate>
                <div>
                  <label htmlFor="oidc-jwt-input" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                    {loginMode === "SUPER_ADMIN"
                      ? "Verified Super Admin OIDC Bearer JWT (audience: abate-api:support, scope: platform-super-admin)"
                      : "Verified OIDC ID / Access JWT (Pilot Session Exchange)"}
                  </label>
                  <div className="auth-secret-wrap">
                    <input
                      id="oidc-jwt-input"
                      type={showJwt ? "text" : "password"}
                      className="auth-input monospace"
                      value={oidcJwtInput}
                      onChange={(e) => setOidcJwtInput(e.target.value)}
                      placeholder="eyJhbGciOiJSUzI1NiIs..."
                      autoComplete="off"
                      aria-invalid={Boolean(validationError)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-pressed={showJwt}
                      aria-label={showJwt ? "Hide JWT token" : "Show JWT token"}
                      onClick={() => setShowJwt((v) => !v)}
                    >
                      {showJwt ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
                <button type="submit" className="btn btn-secondary" disabled={loading || !oidcJwtInput.trim()}>
                  {loading ? "Verifying..." : loginMode === "SUPER_ADMIN" ? "Sign In as Super Admin" : "Exchange OIDC JWT for Session Cookie"}
                </button>
              </form>
            </div>
          )}

          {(onOpenRecovery || onOpenVerifyEmail) && (
            <div className="auth-quick-links">
              {onOpenRecovery && (
                <button type="button" className="auth-link-btn" onClick={onOpenRecovery}>
                  Forgot password or MFA recovery?
                </button>
              )}
              {onOpenVerifyEmail && (
                <button type="button" className="auth-link-btn" onClick={onOpenVerifyEmail}>
                  Verify or resend email code
                </button>
              )}
            </div>
          )}

          {onOpenDemo && (
            <div
              style={{
                padding: "0.85rem 1rem",
                background: "var(--ds-info-bg, #EFF6FF)",
                border: "1px solid var(--ds-info-border, #BFDBFE)",
                borderRadius: "10px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.75rem"
              }}
            >
              <div>
                <strong style={{ fontSize: "0.88rem", color: "var(--ds-ink-900, #0F172A)", display: "block" }}>
                  Interactive Verification &amp; Demo Suite
                </strong>
                <span style={{ fontSize: "0.8rem", color: "var(--ds-ink-600, #475569)" }}>
                  Open the Live Demo Console to run all 12 guided steps, 30-day simulation, and audit checks at once.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onOpenDemo}
              >
                Open Live Demo &amp; Run All
              </button>
            </div>
          )}

          {(onOpenAcceptInvite || onOpenRequestDemo || onOpenRequestAccess) && (
            <div
              style={{
                marginTop: "0.5rem",
                paddingTop: "1rem",
                borderTop: "1px solid var(--ds-ivory-200)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.75rem"
              }}
            >
              <span style={{ fontSize: "0.86rem", color: "var(--muted-text)" }}>
                Pilot onboarding is invitation-only.
              </span>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                {onOpenRequestAccess && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onOpenRequestAccess}>
                    Request Access
                  </button>
                )}
                {onOpenAcceptInvite && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenAcceptInvite}>
                    Accept Invitation Link
                  </button>
                )}
                {onOpenRequestDemo && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenRequestDemo}>
                    Request a Pilot Demo
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
