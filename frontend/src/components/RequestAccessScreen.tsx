// frontend/src/components/RequestAccessScreen.tsx
// Approval-based pilot access request & email verification screen.
// Rules:
// - Copy says "Request access" (never "Sign up") and promises nothing about availability.
// - Collects administrator business contact details only; never any workforce data.
// - Shows only launched packs (GENERIC baseline + LEGAL) and "Tell us your sector" (enables nothing).
// - Separates Country and Primary Data Region / Legal Jurisdiction explicitly.
// - Hidden honeypot field, focusable error summary, input preservation, Idempotency-Key per submit.
// - "Check your email" and email verification confirm screen with uniform non-enumerating copy.

import { useState, useRef, type FormEvent } from "react";
import {
  submitPublicAccessRequest,
  confirmEmailVerification,
  resendEmailVerification,
  ApiError,
  type PublicAccessRequestReceipt
} from "../api/client";

interface RequestAccessScreenProps {
  onBackToSignIn: () => void;
}

export function RequestAccessScreen({ onBackToSignIn }: RequestAccessScreenProps) {
  const [fullName, setFullName] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [organisationName, setOrganisationName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [sizeBand, setSizeBand] = useState<"10-49" | "50-249" | "250-999" | "1000+">("50-249");
  const [sectorInterest, setSectorInterest] = useState<"GENERIC" | "LEGAL" | "OTHER">("GENERIC");
  const [otherSectorNote, setOtherSectorNote] = useState("");
  const [country, setCountry] = useState("United Kingdom");
  const [regionInterest, setRegionInterest] = useState<"eu-west-2" | "eu-central-1" | "us-east-1" | "ap-southeast-2">("eu-west-2");
  const [message, setMessage] = useState("");
  const [consentPrivacy, setConsentPrivacy] = useState(false);
  const [consentContact, setConsentContact] = useState(false);
  const [noEmployeeDataConfirmed, setNoEmployeeDataConfirmed] = useState(false);
  const [honeypot, setHoneypot] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PublicAccessRequestReceipt | null>(null);

  // Email verification confirm & resend step (token submitted in POST JSON body, never URL)
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedMessage, setVerifiedMessage] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const errorRef = useRef<HTMLDivElement>(null);

  const showError = (msg: string) => {
    setError(msg);
    window.setTimeout(() => errorRef.current?.focus(), 0);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const nextFieldErrors: Record<string, string> = {};

    if (fullName.trim().length < 2) nextFieldErrors.fullName = "Full name is required (at least 2 characters).";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail.trim())) nextFieldErrors.workEmail = "Enter a valid organization work email address.";
    if (organisationName.trim().length < 2) nextFieldErrors.organisationName = "Organisation name is required.";
    if (jobTitle.trim().length < 2) nextFieldErrors.jobTitle = "Job title is required.";
    if (country.trim().length < 2) nextFieldErrors.country = "Country is required.";

    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) {
      showError(Object.values(nextFieldErrors)[0]);
      return;
    }

    if (!consentPrivacy || !consentContact) {
      showError("Please confirm both privacy notice and pilot contact consent checkboxes before submitting.");
      return;
    }
    if (!noEmployeeDataConfirmed) {
      showError("Please confirm that this request contains no employee or individual workforce data.");
      return;
    }

    setBusy(true);
    try {
      const idempotencyKey = `access-req-${crypto.randomUUID()}`;
      const res = await submitPublicAccessRequest(
        {
          fullName: fullName.trim(),
          workEmail: workEmail.trim(),
          organisationName: organisationName.trim(),
          jobTitle: jobTitle.trim(),
          sizeBand,
          sectorInterest,
          ...(sectorInterest === "OTHER" && otherSectorNote.trim() ? { otherSectorNote: otherSectorNote.trim() } : {}),
          country: country.trim(),
          regionInterest,
          ...(message.trim() ? { message: message.trim() } : {}),
          consentPrivacy: true,
          consentContact: true,
          noEmployeeDataConfirmed: true,
          ...(honeypot ? { website: honeypot } : {})
        },
        idempotencyKey
      );
      setReceipt(res);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        showError(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        showError(err instanceof Error ? err.message : "Unable to submit access request.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyError(null);
    setVerifiedMessage(null);
    if (verifyCode.trim().length < 20) {
      setVerifyError("Please paste the full single-use verification code from your email.");
      return;
    }
    setVerifyBusy(true);
    try {
      const res = await confirmEmailVerification(verifyCode.trim());
      setVerifiedMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setVerifyError(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setVerifyError(err instanceof Error ? err.message : "Verification could not be completed.");
      }
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleResendCode = async () => {
    if (!workEmail.trim()) return;
    setResendBusy(true);
    setVerifyError(null);
    setResendMessage(null);
    try {
      const res = await resendEmailVerification(workEmail.trim());
      setResendMessage(res.message);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setVerifyError(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setVerifyError(err instanceof Error ? err.message : "Could not resend verification code.");
      }
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <main className="main-content" style={{ maxWidth: 740, margin: "2rem auto" }}>
      <section className="ds-card" aria-labelledby="request-access-heading">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          <div>
            <span className="badge badge-aubergine">APPROVAL-BASED PILOT ACCESS</span>
            <h1 id="request-access-heading" style={{ color: "#2B1B38", margin: "0.45rem 0 0.25rem" }}>
              Request Access to Zoiko Abate
            </h1>
            <p style={{ margin: 0, color: "#2F343A", fontSize: "0.95rem", lineHeight: 1.55 }}>
              Pilot access is approval-based for scoped organizations. Submitting this form does not create a workspace automatically; a Platform Administrator reviews your region, jurisdiction, and sector requirements before provisioning.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToSignIn}>
            Back to Sign In
          </button>
        </div>

        <div
          role="note"
          style={{
            background: "#FFF5F3",
            borderLeft: "4px solid #A83828",
            padding: "0.75rem 1rem",
            borderRadius: 4,
            fontSize: "0.875rem",
            color: "#2F343A",
            marginBottom: "1rem"
          }}
        >
          <strong>Data Minimization Notice:</strong> Enter your own administrator business contact details only. Never enter employee names, personal health information, HR cases, or individual workforce data. Unapproved requests follow a short placeholder retention window (90 days, pending DPO approval).
        </div>

        {error && (
          <div
            ref={errorRef}
            tabIndex={-1}
            className="error-banner"
            role="alert"
            aria-live="assertive"
            style={{ marginBottom: "1rem" }}
          >
            <strong>Please review the following issue:</strong> {error}
          </div>
        )}

        {receipt ? (
          <div style={{ display: "grid", gap: "1rem" }}>
            <div className="success-banner" role="status" style={{ display: "grid", gap: "0.45rem" }}>
              <strong>Check Your Email</strong>
              <div>{receipt.message}</div>
              {receipt.requestId && (
                <div className="monospace" style={{ fontSize: "0.78rem" }}>
                  Request ID: {receipt.requestId}
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => void handleVerify(e)}
              style={{ display: "grid", gap: "0.75rem", padding: "1rem", border: "1px solid #D8D2DF", borderRadius: 6, background: "#FAF9FC" }}
              aria-labelledby="verify-email-heading"
            >
              <h2 id="verify-email-heading" style={{ margin: 0, fontSize: "1.05rem", color: "#2B1B38" }}>
                Confirm Your Work Email
              </h2>
              <p style={{ margin: 0, fontSize: "0.875rem", color: "#2F343A" }}>
                Paste the single-use verification code from your email below. Verification codes are transmitted strictly in the request body and expire after 30 minutes.
              </p>

              {verifyError && (
                <div className="error-banner" role="alert">
                  {verifyError}
                </div>
              )}
              {verifiedMessage && (
                <div className="success-banner" role="status">
                  <strong>Email Verified:</strong> {verifiedMessage}
                </div>
              )}
              {resendMessage && (
                <div className="info-banner" role="status" style={{ background: "#F5F2F8", borderLeft: "4px solid #2B1B38", padding: "0.65rem 0.9rem" }}>
                  {resendMessage}
                </div>
              )}

              <div>
                <label htmlFor="ra-verify-code" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Single-Use Verification Code
                </label>
                <input
                  id="ra-verify-code"
                  type="text"
                  className="select-control monospace"
                  style={{ width: "100%" }}
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Paste verification code from email"
                  autoComplete="one-time-code"
                  required
                />
              </div>

              <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
                <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                  {verifyBusy ? "Verifying..." : "Confirm Email"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={resendBusy}
                  onClick={() => void handleResendCode()}
                >
                  {resendBusy ? "Resending..." : "Resend Verification Code"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setReceipt(null);
                    setVerifyCode("");
                    setVerifyError(null);
                    setVerifiedMessage(null);
                    setResendMessage(null);
                  }}
                >
                  Submit Another Request
                </button>
              </div>
            </form>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "0.9rem" }} noValidate>
            {/* Hidden honeypot field: off-screen, hidden from assistive tech and keyboard users */}
            <div style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }} aria-hidden="true">
              <label htmlFor="ra-website-hp">Company Website (leave blank)</label>
              <input
                id="ra-website-hp"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="ra-fullname" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Full Name
                </label>
                <input
                  id="ra-fullname"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  aria-invalid={Boolean(fieldErrors.fullName)}
                  required
                />
                {fieldErrors.fullName && <div className="auth-field-error">{fieldErrors.fullName}</div>}
              </div>
              <div>
                <label htmlFor="ra-email" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Work Email
                </label>
                <input
                  id="ra-email"
                  type="email"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={workEmail}
                  onChange={(e) => setWorkEmail(e.target.value)}
                  autoComplete="email"
                  placeholder="name@organization.com"
                  aria-invalid={Boolean(fieldErrors.workEmail)}
                  required
                />
                {fieldErrors.workEmail && <div className="auth-field-error">{fieldErrors.workEmail}</div>}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="ra-org" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Organisation
                </label>
                <input
                  id="ra-org"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={organisationName}
                  onChange={(e) => setOrganisationName(e.target.value)}
                  autoComplete="organization"
                  required
                />
              </div>
              <div>
                <label htmlFor="ra-title" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Job Title / Role
                </label>
                <input
                  id="ra-title"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  autoComplete="organization-title"
                  placeholder="Head of Risk / Operations"
                  required
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="ra-size" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Organisation Size Band
                </label>
                <select
                  id="ra-size"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={sizeBand}
                  onChange={(e) => setSizeBand(e.target.value as any)}
                >
                  <option value="10-49">10–49 staff</option>
                  <option value="50-249">50–249 staff</option>
                  <option value="250-999">250–999 staff</option>
                  <option value="1000+">1,000+ staff</option>
                </select>
              </div>
              <div>
                <label htmlFor="ra-sector" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Sector Pack Interest (Launched Packs Only)
                </label>
                <select
                  id="ra-sector"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={sectorInterest}
                  onChange={(e) => setSectorInterest(e.target.value as any)}
                >
                  <option value="GENERIC">Sector-Neutral Baseline (Launched)</option>
                  <option value="LEGAL">UK Legal Sector Pack (Launched)</option>
                  <option value="OTHER">Tell us your sector (enables baseline only)</option>
                </select>
              </div>
            </div>

            {sectorInterest === "OTHER" && (
              <div>
                <label htmlFor="ra-other-sector" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Tell Us Your Sector (informational only; does not enable unlaunched preview packs)
                </label>
                <input
                  id="ra-other-sector"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={otherSectorNote}
                  onChange={(e) => setOtherSectorNote(e.target.value)}
                  placeholder="e.g. Engineering consultancy"
                />
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="ra-country" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Country (Operating Location)
                </label>
                <input
                  id="ra-country"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  autoComplete="country-name"
                  required
                />
              </div>
              <div>
                <label htmlFor="ra-region" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Preferred Data Residency Region
                </label>
                <select
                  id="ra-region"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={regionInterest}
                  onChange={(e) => setRegionInterest(e.target.value as any)}
                >
                  <option value="eu-west-2">UK (eu-west-2)</option>
                  <option value="eu-central-1">EU (eu-central-1)</option>
                  <option value="us-east-1">US East (us-east-1)</option>
                  <option value="ap-southeast-2">APAC / AU (ap-southeast-2)</option>
                </select>
              </div>
            </div>
            <p style={{ margin: "-0.35rem 0 0", fontSize: "0.8rem", color: "#475569" }}>
              Note: Operating country, data residency region, and applicable legal jurisdiction are configured as separate axes during review.
            </p>

            <div>
              <label htmlFor="ra-message" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Optional Pilot Scope Notes (no individual data)
              </label>
              <textarea
                id="ra-message"
                className="select-control"
                style={{ width: "100%", minHeight: 72 }}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Briefly describe your work-design or psychosocial risk pilot objectives"
              />
            </div>

            <label htmlFor="ra-consent-privacy" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
              <input
                id="ra-consent-privacy"
                type="checkbox"
                checked={consentPrivacy}
                onChange={(e) => setConsentPrivacy(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>I acknowledge the Pilot Privacy Notice (placeholder awaiting DPO sign-off) and data minimization scope for this access request.</span>
            </label>

            <label htmlFor="ra-consent-contact" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
              <input
                id="ra-consent-contact"
                type="checkbox"
                checked={consentContact}
                onChange={(e) => setConsentContact(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>I consent to Zoiko Abate contacting me at this work email to verify and review this pilot access request.</span>
            </label>

            <label htmlFor="ra-no-emp" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
              <input
                id="ra-no-emp"
                type="checkbox"
                checked={noEmployeeDataConfirmed}
                onChange={(e) => setNoEmployeeDataConfirmed(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>I confirm this form contains administrator contact details only and zero employee or individual workforce data.</span>
            </label>

            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Submitting Request..." : "Request Access"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setReceipt({
                    accepted: true,
                    nextStep: "CHECK_EMAIL",
                    message: "Enter your single-use verification code below to confirm your work email.",
                    requestId: null
                  })
                }
              >
                Already have a verification code?
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
