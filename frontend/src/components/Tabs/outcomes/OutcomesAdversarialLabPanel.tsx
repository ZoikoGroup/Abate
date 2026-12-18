// frontend/src/components/Tabs/outcomes/OutcomesAdversarialLabPanel.tsx
// Stage 9 — Sandbox Plane Authority Separation & Claim Safeguard Lab (devTokenEnabled only).
import { Badge } from "../../ui";

export interface OutcomesAdversarialLabPanelProps {
  loading: boolean;
  hasToken: boolean;
  planeBEnabled: boolean;
  onTestProhibitedClaim: () => void | Promise<void>;
  onTestPrematureClosure: () => void | Promise<void>;
}

export function OutcomesAdversarialLabPanel({
  loading,
  hasToken,
  planeBEnabled,
  onTestProhibitedClaim,
  onTestPrematureClosure
}: OutcomesAdversarialLabPanelProps) {
  return (
    <section className="lab-banner" aria-labelledby="outcomes-lab-heading" id="outcomes-adversarial-lab">
      <div className="lab-header">
        <div className="lab-title" id="outcomes-lab-heading">
          <span
            aria-hidden="true"
            style={{
              display: "inline-block",
              width: "8px",
              height: "8px",
              borderRadius: "50%",
              background: "#38BDF8",
              boxShadow: "0 0 8px #38BDF8"
            }}
          />
          <span>Plane Authority Separation &amp; Claim Safeguard Lab (Sandbox)</span>
        </div>
        <Badge tone="neutral">ZAB-ENG-001 Invariant Enforcement</Badge>
      </div>
      <p style={{ fontSize: "0.825rem", color: "#CBD5E1", lineHeight: 1.5, margin: "0.25rem 0 1rem 0" }}>
        Verify the architectural boundaries between Plane A and Plane B. Test prohibited claim rejection and ensure
        AI Change workflows cannot be closed without prerequisite assurance evidence.
      </p>

      <div className="lab-grid">
        <button
          type="button"
          onClick={() => void onTestProhibitedClaim()}
          disabled={loading || !hasToken || !planeBEnabled}
          className="lab-card-btn border-rose"
        >
          <div className="lab-btn-title" style={{ color: "#FCA5A5" }}>
            1. Prohibited Claim Injection
          </div>
          <div className="lab-btn-desc">
            Submit evaluation claiming &ldquo;reduces employee stress and mitigates hazard&rdquo;. Blocked fail-closed.
          </div>
        </button>

        <button
          type="button"
          onClick={() => void onTestPrematureClosure()}
          disabled={loading || !hasToken}
          className="lab-card-btn border-amber"
        >
          <div className="lab-btn-title" style={{ color: "#FCD34D" }}>
            2. Premature AI Closure Attack
          </div>
          <div className="lab-btn-desc">
            Advance AI Change to CLOSED without required verification receipts. Stage guard blocks transition.
          </div>
        </button>
      </div>
    </section>
  );
}
