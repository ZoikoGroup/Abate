// frontend/src/components/SessionExpiredScreen.tsx
// Dedicated session-expired recovery view (Stage A, Screen 6).
// Allows attempting a single HttpOnly cookie refresh (when permitted) or returning cleanly to Sign In.
import { useState } from "react";
import { Badge } from "./ui";

export interface SessionExpiredScreenProps {
  message?: string | null;
  requestId?: string | null;
  onTryRefresh?: () => Promise<boolean>;
  onReturnToSignIn: () => void;
  onSignOutEverywhere?: () => Promise<void>;
}

export function SessionExpiredScreen({
  message,
  requestId,
  onTryRefresh,
  onReturnToSignIn,
  onSignOutEverywhere
}: SessionExpiredScreenProps) {
  const [busy, setBusy] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const handleRefresh = async () => {
    if (!onTryRefresh) return;
    setBusy(true);
    setRefreshError(null);
    try {
      const ok = await onTryRefresh();
      if (!ok) {
        setRefreshError("Your session cannot be renewed automatically. Please sign in again.");
      }
    } catch (err: unknown) {
      setRefreshError(err instanceof Error ? err.message : "Session renewal failed. Please sign in again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-page-wrapper" id="content" data-testid="session-expired-screen">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Session Security">
          <div>
            <span className="auth-aside-eyebrow">SESSION SECURITY</span>
            <h2 className="auth-aside-title">Your session has expired</h2>
            <p className="auth-aside-lead">
              For your security, Zoiko Abate enforces bounded idle and absolute session lifetimes with CSRF-protected HttpOnly cookies.
            </p>
          </div>
          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>Bounded Lifetimes</strong>
              <span>Session renewal cannot extend past the absolute session limit or bypass MFA step-up requirements.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Immediate Revocation</strong>
              <span>Signing out everywhere revokes all active browser sessions immediately.</span>
            </li>
          </ul>
          <div className="auth-aside-footer">
            <span>Zoiko Abate Identity Perimeter</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="session-expired-heading" role="region">
          <div>
            <Badge tone="warning">SESSION EXPIRED</Badge>
            <h1 id="session-expired-heading" className="ds-auth-heading" style={{ marginTop: "0.65rem" }}>
              Session Expired
            </h1>
            <p className="ds-auth-lead">
              {message || "Your session expired due to inactivity, timeout, or revocation. Sign in again to continue."}
            </p>
            {requestId && (
              <p className="monospace" style={{ marginTop: "0.6rem", fontSize: "0.8rem", color: "var(--ds-ink-600)" }}>
                Support Reference (X-Request-Id): {requestId}
              </p>
            )}
          </div>

          {refreshError && (
            <div className="ds-auth-callout ds-auth-callout--warning" role="alert">
              {refreshError}
            </div>
          )}

          <div className="ds-auth-actions">
            {onTryRefresh && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleRefresh()}
                disabled={busy}
              >
                {busy ? "Checking Session..." : "Try Refresh Session"}
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={onReturnToSignIn} disabled={busy}>
              Return to Sign In
            </button>
            {onSignOutEverywhere && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void onSignOutEverywhere()}
                disabled={busy}
              >
                End All Sessions
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
