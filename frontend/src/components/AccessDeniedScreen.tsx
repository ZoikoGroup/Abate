// frontend/src/components/AccessDeniedScreen.tsx
// Uniform safe access-denied view that never reveals whether a tenant or resource exists.
import { Badge } from "./ui";

interface AccessDeniedScreenProps {
  reason?: string | null;
  requestId?: string | null;
  onReturnToSignIn: () => void;
  onRequestDemo?: () => void;
}

export function AccessDeniedScreen({
  reason,
  requestId,
  onReturnToSignIn,
  onRequestDemo
}: AccessDeniedScreenProps) {
  return (
    <main className="auth-page-wrapper" id="content">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Access Control Policy">
          <div>
            <span className="auth-aside-eyebrow">ACCESS CONTROL</span>
            <h2 className="auth-aside-title">Uniform, non-enumerating responses</h2>
            <p className="auth-aside-lead">
              For tenant isolation and security, Zoiko Abate returns the same safe response whether a membership is missing, expired, or outside your authorized scope.
            </p>
          </div>
          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>Fail-Closed Authorization</strong>
              <span>Every route and navigation item requires an explicit active grant from the server.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Invitation-Only Onboarding</strong>
              <span>Contact your Tenant Administrator to request a role grant or workspace invitation.</span>
            </li>
          </ul>
          <div className="auth-aside-footer">
            <span>Zoiko Abate Identity Perimeter</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="access-denied-heading" role="region">
          <div>
            <Badge tone="coral" className="badge-coral">ACCESS DENIED</Badge>
            <h1 id="access-denied-heading" className="ds-auth-heading" style={{ marginTop: "0.65rem" }}>
              Workspace Access Unavailable
            </h1>
            <p className="ds-auth-lead">
              {reason ||
                "Access to the requested workspace cannot be granted. Your account may not have an active membership or may require an invitation from your Tenant Administrator."}
            </p>
            {requestId && (
              <p className="monospace" style={{ marginTop: "0.6rem", fontSize: "0.8rem", color: "var(--ds-ink-600)" }}>
                Support Reference (X-Request-Id): {requestId}
              </p>
            )}
          </div>

          <div role="note" className="ds-auth-callout">
            For tenant isolation and security, Zoiko Abate returns a uniform message whenever a workspace membership is missing,
            expired, or outside your authorized scope.
          </div>

          <div className="ds-auth-actions">
            <button type="button" className="btn btn-primary" onClick={onReturnToSignIn}>
              Return to Sign In
            </button>
            {onRequestDemo && (
              <button type="button" className="btn btn-secondary" onClick={onRequestDemo}>
                Request a Pilot Demo
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
