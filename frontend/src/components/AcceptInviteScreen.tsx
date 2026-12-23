// frontend/src/components/AcceptInviteScreen.tsx
// Single-use signed invitation acceptance flow with work-email binding and MFA enforcement.
import { useState, type FormEvent } from "react";
import { acceptInvitation, ApiError, type AcceptInvitationResult } from "../api/client";

interface AcceptInviteScreenProps {
  initialToken?: string;
  devTokenEnabled: boolean;
  onAccepted: (result: AcceptInvitationResult) => Promise<void>;
  onBackToSignIn: () => void;
}

export function AcceptInviteScreen({
  initialToken = "",
  devTokenEnabled,
  onAccepted,
  onBackToSignIn
}: AcceptInviteScreenProps) {
  const [inviteToken, setInviteToken] = useState(initialToken);
  const [email, setEmail] = useState("");
  const [externalSubject, setExternalSubject] = useState("");
  const [idToken, setIdToken] = useState("");
  const [mfaVerified, setMfaVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!inviteToken.trim()) {
      setError("Paste the signed single-use invitation token from your invitation link.");
      return;
    }
    if (!email.trim()) {
      setError("Enter the exact work email address the invitation was issued to.");
      return;
    }
    if (!mfaVerified && !idToken.trim()) {
      setError("Multi-factor authentication (MFA) verification is required to activate your workspace membership.");
      return;
    }

    setBusy(true);
    try {
      const result = await acceptInvitation({
        inviteToken: inviteToken.trim(),
        email: email.trim(),
        externalSubject: externalSubject.trim() || undefined,
        idToken: idToken.trim() || undefined,
        mfaConfirmed: mfaVerified
      });
      await onAccepted(result);
    } catch (err: unknown) {
      // Preserve entered email and form fields so the user never loses typed input on failure.
      if (err instanceof ApiError) {
        setError(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Could not accept invitation.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-page-wrapper" id="content">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Invitation Security">
          <div>
            <span className="auth-aside-eyebrow">ZOIKO ABATE ENTERPRISE</span>
            <h2 className="auth-aside-title">Accept your workspace invitation</h2>
            <p className="auth-aside-lead">
              Invitations are single-use, time-bounded (24–72 hours), cryptographically bound to your work email and workspace, and require multi-factor authentication.
            </p>
          </div>
          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>Work-Email Bound</strong>
              <span>Only the exact invited work email address can activate this membership.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Second Verification Step</strong>
              <span>Identity provider MFA is required before activating access.</span>
            </li>
          </ul>
          <div className="auth-aside-footer">
            <span>Zoiko Abate Identity Perimeter</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="accept-invite-heading">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
            <div>
              <span className="ds-badge ds-badge--aubergine">Single-use invitation</span>
              <h1 id="accept-invite-heading" className="ds-auth-heading" style={{ marginTop: "0.5rem" }}>
                Accept Workspace Invitation
              </h1>
              <p className="ds-auth-lead">
                Enter your invitation token and work email to activate your workspace membership.
              </p>
            </div>
            <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onBackToSignIn}>
              Back to Sign In
            </button>
          </div>

          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "1rem" }}>
            <div className="ds-field">
              <label htmlFor="accept-invite-token" className="ds-field-label">
                Signed Invitation Token
              </label>
              <input
                id="accept-invite-token"
                type="text"
                className="form-input monospace"
                style={{ width: "100%" }}
                value={inviteToken}
                onChange={(e) => setInviteToken(e.target.value)}
                placeholder="Paste signed invitation token"
                required
              />
            </div>

            <div className="ds-field">
              <label htmlFor="accept-invite-email" className="ds-field-label">
                Work Email Address
              </label>
              <input
                id="accept-invite-email"
                type="email"
                className="form-input"
                style={{ width: "100%" }}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@organization.com"
                autoComplete="email"
                required
              />
            </div>

            {devTokenEnabled ? (
              <div className="ds-field">
                <label htmlFor="accept-invite-subject" className="ds-field-label">
                  OIDC Subject Identifier (Optional in local dev)
                </label>
                <input
                  id="accept-invite-subject"
                  type="text"
                  className="form-input"
                  style={{ width: "100%" }}
                  value={externalSubject}
                  onChange={(e) => setExternalSubject(e.target.value)}
                  placeholder="oidc|user-work-email"
                />
              </div>
            ) : (
              <div className="ds-field">
                <label htmlFor="accept-invite-idtoken" className="ds-field-label">
                  Verified OIDC ID Token (with MFA claim)
                </label>
                <input
                  id="accept-invite-idtoken"
                  type="password"
                  className="form-input"
                  style={{ width: "100%" }}
                  value={idToken}
                  onChange={(e) => setIdToken(e.target.value)}
                  placeholder="eyJhbGciOiJSUzI1NiIs..."
                  autoComplete="off"
                  required
                />
              </div>
            )}

            <div className="ds-auth-callout">
              <label htmlFor="accept-invite-mfa" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "var(--ds-ink-800)" }}>
                <input
                  id="accept-invite-mfa"
                  type="checkbox"
                  checked={mfaVerified}
                  onChange={(e) => setMfaVerified(e.target.checked)}
                  style={{ marginTop: "0.2rem" }}
                />
                <span>
                  <strong>Confirm Multi-Factor Authentication (MFA):</strong> I have completed MFA verification with my Identity Provider to activate this workspace membership.
                </span>
              </label>
            </div>

            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
              <button type="submit" className="ds-btn ds-btn--primary" disabled={busy}>
                {busy ? "Activating Membership..." : "Accept Invitation & Sign In"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
