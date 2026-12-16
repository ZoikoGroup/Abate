// frontend/src/components/AuthRecoveryScreen.tsx
// Handles Account Recovery (/forgot-password, /reset-password) and
// Standalone Email Verification + Resend (/auth/verify, /auth/confirm).
// Security:
// - Never stores or accepts local employee passwords (federated OIDC IdP architecture).
// - Verification codes are submitted strictly in JSON POST body (never URL query params).
// - Resend verification returns uniform non-enumerating 202 confirmation.

import { useState, useRef, type FormEvent } from "react";
import {
  confirmEmailVerification,
  resendEmailVerification,
  ApiError,
  type OidcConfig
} from "../api/client";

export interface AuthRecoveryScreenProps {
  mode: "recovery" | "verify";
  oidcConfig: OidcConfig | null;
  onBackToSignIn: () => void;
  onNavigatePath: (path: string) => void;
}

export function AuthRecoveryScreen({
  mode,
  oidcConfig,
  onBackToSignIn,
  onNavigatePath
}: AuthRecoveryScreenProps) {
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedMessage, setVerifiedMessage] = useState<string | null>(null);

  const [resendEmail, setResendEmail] = useState("");
  const [resendBusy, setResendBusy] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  const errorRef = useRef<HTMLDivElement>(null);

  const handleConfirmVerify = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyError(null);
    setVerifiedMessage(null);
    const cleaned = verifyCode.trim();
    if (cleaned.length < 20) {
      setVerifyError("Please enter the complete single-use verification code from your email.");
      window.setTimeout(() => errorRef.current?.focus(), 0);
      return;
    }
    setVerifyBusy(true);
    try {
      const res = await confirmEmailVerification(cleaned);
      setVerifiedMessage(res.message);
      setVerifyCode("");
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setVerifyError(`${err.message}${err.requestId ? ` (Request ID: ${err.requestId})` : ""}`);
      } else {
        setVerifyError(err instanceof Error ? err.message : "Email verification failed.");
      }
      window.setTimeout(() => errorRef.current?.focus(), 0);
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleResend = async (e: FormEvent) => {
    e.preventDefault();
    setResendError(null);
    setResendNotice(null);
    const trimmed = resendEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setResendError("Please enter a valid organization work email address.");
      return;
    }
    setResendBusy(true);
    try {
      const res = await resendEmailVerification(trimmed);
      setResendNotice(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setResendError(`${err.message}${err.requestId ? ` (Request ID: ${err.requestId})` : ""}`);
      } else {
        setResendError(err instanceof Error ? err.message : "Unable to resend verification code.");
      }
    } finally {
      setResendBusy(false);
    }
  };

  if (mode === "verify") {
    return (
      <main className="auth-page-wrapper" id="content">
        <div className="auth-split-grid">
          <aside className="auth-brand-aside" aria-label="Verification Security Guarantees">
            <div>
              <span className="auth-aside-eyebrow">EMAIL VERIFICATION</span>
              <h2 className="auth-aside-title">Confirm your work email address</h2>
              <p className="auth-aside-lead">
                Pilot access verification codes are single-use, cryptographically hashed at rest, and expire after 30 minutes.
              </p>
            </div>
            <ul className="auth-pillar-list">
              <li className="auth-pillar-item">
                <strong>Body-Only Transmission</strong>
                <span>Codes are submitted exclusively in encrypted POST bodies — never exposed in URLs or server access logs.</span>
              </li>
              <li className="auth-pillar-item">
                <strong>Non-Enumerating Responses</strong>
                <span>Resend requests never disclose whether an email address is registered or pending review.</span>
              </li>
              <li className="auth-pillar-item">
                <strong>Brute-Force Protected</strong>
                <span>Verification endpoints enforce strict per-IP and per-request rate limits with automatic token rotation.</span>
              </li>
            </ul>
            <div className="auth-aside-footer">
              <span>Zoiko Abate Identity Perimeter</span>
              <span>ZAB-ENG-001</span>
            </div>
          </aside>

          <section className="auth-card-panel" aria-labelledby="standalone-verify-heading">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", flexWrap: "wrap" }}>
              <div>
                <h1 id="standalone-verify-heading" style={{ color: "var(--aubergine)", margin: 0, fontSize: "1.45rem" }}>
                  Verify Your Work Email
                </h1>
                <p style={{ margin: "0.3rem 0 0", color: "var(--muted-text)", fontSize: "0.9rem" }}>
                  Enter the verification code sent to your organization work email after submitting a pilot access request.
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToSignIn}>
                Back to Sign In
              </button>
            </div>

            {verifyError && (
              <div ref={errorRef} tabIndex={-1} className="error-banner" role="alert" aria-live="assertive">
                {verifyError}
              </div>
            )}
            {verifiedMessage && (
              <div className="success-banner" role="status">
                <strong>Email Verified:</strong> {verifiedMessage}
              </div>
            )}

            <form onSubmit={(e) => void handleConfirmVerify(e)} style={{ display: "grid", gap: "0.85rem" }} noValidate>
              <div>
                <label htmlFor="standalone-verify-code" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                  Single-Use Verification Code
                </label>
                <input
                  id="standalone-verify-code"
                  type="text"
                  className="auth-input monospace"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Paste verification code from your email"
                  autoComplete="one-time-code"
                  aria-invalid={Boolean(verifyError)}
                  required
                />
              </div>
              <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
                <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                  {verifyBusy ? "Verifying..." : "Confirm Email Address"}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => onNavigatePath("/request-access")}>
                  Submit New Access Request
                </button>
              </div>
            </form>

            <hr style={{ border: 0, borderTop: "1px solid var(--card-border)", margin: "0.5rem 0" }} />

            <form onSubmit={(e) => void handleResend(e)} style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="resend-code-heading" noValidate>
              <h2 id="resend-code-heading" style={{ margin: 0, fontSize: "1.02rem", color: "var(--aubergine)" }}>
                Code Expired or Didn&apos;t Arrive?
              </h2>
              <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted-text)" }}>
                Request a fresh 30-minute single-use code. Any prior unused verification code for that request will be invalidated.
              </p>

              {resendError && (
                <div className="error-banner" role="alert">
                  {resendError}
                </div>
              )}
              {resendNotice && (
                <div className="success-banner" role="status">
                  {resendNotice}
                </div>
              )}

              <div>
                <label htmlFor="resend-work-email" className="context-label" style={{ display: "block", marginBottom: "0.35rem" }}>
                  Organization Work Email
                </label>
                <input
                  id="resend-work-email"
                  type="email"
                  className="auth-input"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="name@organization.com"
                  autoComplete="email"
                  required
                />
              </div>
              <div>
                <button type="submit" className="btn btn-secondary" disabled={resendBusy}>
                  {resendBusy ? "Sending..." : "Resend Verification Code"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="auth-page-wrapper" id="content">
      <div className="auth-split-grid">
        <aside className="auth-brand-aside" aria-label="Federated Identity Recovery">
          <div>
            <span className="auth-aside-eyebrow">ACCOUNT &amp; ACCESS RECOVERY</span>
            <h2 className="auth-aside-title">Federated Identity Protection</h2>
            <p className="auth-aside-lead">
              Zoiko Abate authenticates exclusively through your organization&apos;s enterprise Identity Provider (OIDC + PKCE + MFA). Abate never stores employee passwords.
            </p>
          </div>
          <ul className="auth-pillar-list">
            <li className="auth-pillar-item">
              <strong>Zero Local Passwords</strong>
              <span>Password resets and MFA re-enrollment happen directly inside your corporate IdP (Okta, Entra ID, Google Workspace, Auth0).</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Instant Session Revocation</strong>
              <span>Lost devices or compromised sessions can be terminated immediately by your Tenant Admin or via &ldquo;End All Sessions&rdquo;.</span>
            </li>
            <li className="auth-pillar-item">
              <strong>Single-Use Invitations</strong>
              <span>Expired workspace invitations cannot be reused; ask your Tenant Admin to issue a fresh 48-hour signed invitation link.</span>
            </li>
          </ul>
          <div className="auth-aside-footer">
            <span>Zero-Impersonation Security Model</span>
            <span>OIDC / PKCE S256</span>
          </div>
        </aside>

        <section className="auth-card-panel" aria-labelledby="recovery-heading">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", flexWrap: "wrap" }}>
            <div>
              <h1 id="recovery-heading" style={{ color: "var(--aubergine)", margin: 0, fontSize: "1.45rem" }}>
                Account Recovery &amp; Sign-In Help
              </h1>
              <p style={{ margin: "0.3rem 0 0", color: "var(--muted-text)", fontSize: "0.9rem" }}>
                Choose the recovery path that matches your sign-in issue.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToSignIn}>
              Back to Sign In
            </button>
          </div>

          <div style={{ display: "grid", gap: "0.85rem" }}>
            <div style={{ padding: "1rem", border: "1px solid var(--card-border)", borderRadius: 8, background: "#FAF9FC" }}>
              <h2 style={{ margin: "0 0 0.35rem", fontSize: "1rem", color: "var(--aubergine)" }}>
                1. Forgot Password or Locked MFA Device
              </h2>
              <p style={{ margin: "0 0 0.65rem", fontSize: "0.875rem", color: "var(--graphite)", lineHeight: 1.5 }}>
                Reset your password or recover MFA directly with your organization&apos;s Identity Provider
                {oidcConfig?.issuer ? (
                  <> (<code className="monospace-badge">{oidcConfig.issuer}</code>)</>
                ) : null}
                . Once restored, return to Zoiko Abate and sign in via OIDC.
              </p>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={onBackToSignIn}>
                  Return to OIDC Sign In
                </button>
              </div>
            </div>

            <div style={{ padding: "1rem", border: "1px solid var(--card-border)", borderRadius: 8, background: "#FAF9FC" }}>
              <h2 style={{ margin: "0 0 0.35rem", fontSize: "1rem", color: "var(--aubergine)" }}>
                2. Expired Invitation Link
              </h2>
              <p style={{ margin: "0 0 0.65rem", fontSize: "0.875rem", color: "var(--graphite)", lineHeight: 1.5 }}>
                Workspace invitations are single-use and bound to your email address. If your invitation expired or was revoked, request a new invitation from your Tenant Administrator, or paste your active token below.
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigatePath("/invite/accept")}>
                Accept an Active Invitation
              </button>
            </div>

            <div style={{ padding: "1rem", border: "1px solid var(--card-border)", borderRadius: 8, background: "#FAF9FC" }}>
              <h2 style={{ margin: "0 0 0.35rem", fontSize: "1rem", color: "var(--aubergine)" }}>
                3. Pending Pilot Access Verification Code
              </h2>
              <p style={{ margin: "0 0 0.65rem", fontSize: "0.875rem", color: "var(--graphite)", lineHeight: 1.5 }}>
                Need to confirm your work email or resend an expired 30-minute verification code for a pilot access request?
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigatePath("/auth/verify")}>
                Verify or Resend Email Code
              </button>
            </div>

            <div style={{ padding: "1rem", border: "1px solid var(--card-border)", borderRadius: 8, background: "#FAF9FC" }}>
              <h2 style={{ margin: "0 0 0.35rem", fontSize: "1rem", color: "var(--aubergine)" }}>
                4. Contact Platform Security / Support
              </h2>
              <p style={{ margin: "0 0 0.65rem", fontSize: "0.875rem", color: "var(--graphite)", lineHeight: 1.5 }}>
                Platform operators cannot impersonate your account or view workforce data, but can assist your Tenant Admin with OIDC issuer configuration or session revocation.
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigatePath("/support/request")}>
                Open Support Request
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
