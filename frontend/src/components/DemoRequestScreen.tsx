// frontend/src/components/DemoRequestScreen.tsx
// Sales-led pilot demo intake form with explicit consent and no-employee-data attestation.
import { useState, type FormEvent } from "react";
import { submitDemoRequest, ApiError, type DemoRequestReceipt } from "../api/client";

interface DemoRequestScreenProps {
  onBackToSignIn: () => void;
}

export function DemoRequestScreen({ onBackToSignIn }: DemoRequestScreenProps) {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [organization, setOrganization] = useState("");
  const [region, setRegion] = useState("eu-west-2");
  const [areaOfInterest, setAreaOfInterest] = useState("Psychosocial risk & work-design pilot");
  const [consentGiven, setConsentGiven] = useState(false);
  const [noEmployeeDataAttested, setNoEmployeeDataAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<DemoRequestReceipt | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!consentGiven) {
      setError("Please confirm consent for Zoiko Abate to contact you regarding your demo request.");
      return;
    }
    if (!noEmployeeDataAttested) {
      setError("Please confirm that this form contains no employee or individual workforce data.");
      return;
    }
    setBusy(true);
    try {
      const res = await submitDemoRequest({
        email: email.trim(),
        fullName: fullName.trim(),
        organizationName: organization.trim(),
        region: region.trim(),
        areaOfInterest: areaOfInterest.trim(),
        consentGiven: true,
        noEmployeeDataConfirmed: true
      });
      setReceipt(res);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (Request ID: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Could not submit demo request.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="main-content" style={{ maxWidth: 680, margin: "2rem auto" }}>
      <section className="card" aria-labelledby="demo-request-heading">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          <div>
            <span className="badge badge-aubergine">SALES-LED PILOT ONBOARDING</span>
            <h1 id="demo-request-heading" style={{ color: "#2B1B38", margin: "0.45rem 0 0.25rem" }}>
              Request a Zoiko Abate Demo
            </h1>
            <p style={{ margin: 0, color: "#2F343A", fontSize: "0.95rem" }}>
              Tenants require explicit region, jurisdiction, and sector pack provisioning by a Platform Administrator before first sign-in.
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
          <strong>Important:</strong> Do not include employee names, personal health data, HR case details, or individual workforce data anywhere in this form.
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: "1rem" }}>
            {error}
          </div>
        )}

        {receipt ? (
          <div className="success-banner" role="status" style={{ display: "grid", gap: "0.5rem" }}>
            <strong>Demo Request Recorded ({receipt.status})</strong>
            <div>Reference ID: <code>{receipt.id}</code></div>
            <div>Submitted: {new Date(receipt.createdAt).toLocaleString()}</div>
            <div>{receipt.message}</div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "grid", gap: "0.9rem" }}>
            <div>
              <label htmlFor="demo-email" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Work Email
              </label>
              <input
                id="demo-email"
                type="email"
                className="select-control"
                style={{ width: "100%" }}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex.morgan@organization.com"
                autoComplete="email"
                required
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="demo-fullname" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Full Name
                </label>
                <input
                  id="demo-fullname"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Morgan"
                  required
                />
              </div>
              <div>
                <label htmlFor="demo-org" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Organization
                </label>
                <input
                  id="demo-org"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
<<<<<<< HEAD
                  placeholder="Acme Legal LLP"
=======
                  placeholder="Your organization name"
>>>>>>> cd0be896883292fd4b311f8946a48a172cc96efe
                  required
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="demo-region" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Primary Data Region
                </label>
                <select
                  id="demo-region"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                >
                  <option value="eu-west-2">UK (eu-west-2)</option>
                  <option value="eu-central-1">EU (eu-central-1)</option>
                  <option value="us-east-1">US East (us-east-1)</option>
                  <option value="ap-southeast-2">APAC / AU (ap-southeast-2)</option>
                </select>
              </div>
              <div>
                <label htmlFor="demo-interest" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                  Area of Interest
                </label>
                <input
                  id="demo-interest"
                  type="text"
                  className="select-control"
                  style={{ width: "100%" }}
                  value={areaOfInterest}
                  onChange={(e) => setAreaOfInterest(e.target.value)}
                  required
                />
              </div>
            </div>

            <label htmlFor="demo-consent" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
              <input
                id="demo-consent"
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>I consent to Zoiko Abate storing these business contact details to review and schedule a pilot demo.</span>
            </label>

            <label htmlFor="demo-no-emp" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem", cursor: "pointer", color: "#2F343A" }}>
              <input
                id="demo-no-emp"
                type="checkbox"
                checked={noEmployeeDataAttested}
                onChange={(e) => setNoEmployeeDataAttested(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>I confirm this submission contains no employee or personal workforce data.</span>
            </label>

            <div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Submitting Request..." : "Submit Demo Request"}
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
