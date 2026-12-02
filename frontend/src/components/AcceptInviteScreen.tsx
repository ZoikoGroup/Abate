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
    <main className="main-content" style={{ maxWidth: 680, margin: "2rem auto" }}>
      <section className="card" aria-labelledby="accept-invite-heading">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          <div>
            <span className="badge badge-aubergine">SINGLE-USE SIGNED INVITATION</span>
            <h1 id="accept-invite-heading" style={{ color: "#2B1B38", margin: "0.45rem 0 0.25rem" }}>
              Accept Workspace Invitation
            </h1>
            <p style={{ margin: 0, color: "#2F343A", fontSize: "0.95rem" }}>
              Invitations are single-use, time-bounded (24–72 hours), cryptographically bound to your work email and tenant, and require MFA.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToSignIn}>
            Back to Sign In
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: "1rem" }}>
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "1rem" }}>
          <div>
            <label htmlFor="accept-invite-token" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
              Signed Invitation Token
            </label>
            <input
              id="accept-invite-token"
              type="text"
              className="select-control"
              style={{ width: "100%", fontFamily: "monospace" }}
              value={inviteToken}
              onChange={(e) => setInviteToken(e.target.value)}
              placeholder="Paste signed invitation token"
              required
            />
          </div>

          <div>
            <label htmlFor="accept-invite-email" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
              Work Email Address
            </label>
            <input
              id="accept-invite-email"
              type="email"
              className="select-control"
              style={{ width: "100%" }}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@organization.com"
              autoComplete="email"
              required
            />
          </div>

          {devTokenEnabled ? (
            <div>
              <label htmlFor="accept-invite-subject" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                OIDC Subject Identifier (Optional in local dev)
              </label>
              <input
                id="accept-invite-subject"
                type="text"
                className="select-control"
                style={{ width: "100%" }}
                value={externalSubject}
                onChange={(e) => setExternalSubject(e.target.value)}
                placeholder="oidc|user-work-email"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="accept-invite-idtoken" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Verified OIDC ID Token (with MFA claim)
              </label>
              <input
                id="accept-invite-idtoken"
                type="password"
                className="select-control"
                style={{ width: "100%" }}
                value={idToken}
                onChange={(e) => setIdToken(e.target.value)}
                placeholder="eyJhbGciOiJSUzI1NiIs..."
                autoComplete="off"
                required
              />
            </div>
          )}

          <div
            style={{
              background: "#F5F2F8",
              borderLeft: "4px solid #2B1B38",
              padding: "0.75rem 1rem",
              borderRadius: 4
            }}
          >
            <label htmlFor="accept-invite-mfa" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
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
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Activating Membership..." : "Accept Invitation & Sign In"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
