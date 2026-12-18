// frontend/src/components/Tabs/outcomes/OutcomesPlaneBPanel.tsx
// Stage 9, Screen 26 — Work-Design Outcomes (Plane B) isolated behind outcomes_plane_b feature flag.
import type { OutcomeDefinitionView, OutcomeEvaluationView } from "../../../api/client";
import { formatTenantDateTime } from "../../../utils/datetime";
import { PlaneBadge } from "../../PlaneBadge";
import { PermittedClaims } from "../../PermittedClaims";
import { Badge, Card, StateView } from "../../ui";

export interface OutcomesPlaneBPanelProps {
  planeBEnabled: boolean;
  loadingFlags: boolean;
  loading: boolean;
  outcomeDefs: OutcomeDefinitionView[];
  evaluations: OutcomeEvaluationView[];
  selectedOutcomeId: string;
  onChangeSelectedOutcomeId: (id: string) => void;
  evalReleaseId: string;
  onChangeEvalReleaseId: (id: string) => void;
  claimText: string;
  onChangeClaimText: (text: string) => void;
  evalConfidence: "HIGH" | "MEDIUM" | "LOW";
  onChangeEvalConfidence: (c: "HIGH" | "MEDIUM" | "LOW") => void;
  evalSeriesBreak: boolean;
  onChangeEvalSeriesBreak: (v: boolean) => void;
  displayTimezone?: string | null;
  onTogglePlaneBFlag: () => void | Promise<void>;
  onEvaluateOutcome: () => void | Promise<void>;
}

export function OutcomesPlaneBPanel({
  planeBEnabled,
  loadingFlags,
  loading,
  outcomeDefs,
  evaluations,
  selectedOutcomeId,
  onChangeSelectedOutcomeId,
  evalReleaseId,
  onChangeEvalReleaseId,
  claimText,
  onChangeClaimText,
  evalConfidence,
  onChangeEvalConfidence,
  evalSeriesBreak,
  onChangeEvalSeriesBreak,
  displayTimezone = null,
  onTogglePlaneBFlag,
  onEvaluateOutcome
}: OutcomesPlaneBPanelProps) {
  return (
    <Card
      title="Work-Design Outcome Evaluations"
      subtitle="Evaluate cohort operational performance without claiming individual employee resilience or Plane A hazard mitigation."
      actions={<PlaneBadge plane="B" showLabel={false} />}
    >
      <div id="outcomes-plane-b" className="ds-stack">
        <div
          role="note"
          style={{
            padding: "0.5rem 0.7rem",
            background: "var(--ds-ivory-50, #F8FAFC)",
            border: "1px solid var(--ds-border, #CBD5E1)",
            borderRadius: "6px",
            fontSize: "0.78rem",
            color: "var(--ds-ink-700, #334155)"
          }}
        >
          <strong>Plane B Standing Rule:</strong> These results do not change the status of any risk above.
        </div>

        {!planeBEnabled ? (
          <div
            style={{
              padding: "1.5rem",
              background: "#FEF2F2",
              border: "1px dashed #FCA5A5",
              borderRadius: "8px",
              textAlign: "center",
              color: "#991B1B"
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: "0.5rem" }}>Plane B Feature Flag Disabled</div>
            <div style={{ fontSize: "0.8rem", marginBottom: "1rem" }}>
              To evaluate work-design outcomes or access Plane B metrics, enable the <code>outcomes_plane_b</code> feature flag.
            </div>
            <button
              type="button"
              onClick={() => void onTogglePlaneBFlag()}
              disabled={loadingFlags}
              className="btn btn-primary btn-sm"
            >
              Enable Plane B Now
            </button>
          </div>
        ) : (
          <div className="ds-stack">
            <div className="form-group">
              <label htmlFor="outcome-metric-select" className="form-label">Outcome Metric Definition</label>
              <select
                id="outcome-metric-select"
                value={selectedOutcomeId}
                onChange={(e) => onChangeSelectedOutcomeId(e.target.value)}
                className="select-control"
                style={{ width: "100%" }}
              >
                {outcomeDefs.map((d) => (
                  <option key={d.id} value={d.outcomeId}>
                    {d.outcomeId} ({d.family}) - {d.unit}{d.isPrototype ? " · shared prototype" : " · this company"}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="outcome-release-id" className="form-label">Originating Release Evidence ID</label>
              <input
                id="outcome-release-id"
                type="text"
                value={evalReleaseId}
                onChange={(e) => onChangeEvalReleaseId(e.target.value)}
                className="text-control monospace"
                style={{ width: "100%" }}
              />
            </div>

            <div className="form-group">
              <label htmlFor="outcome-claim-text" className="form-label">Permitted Performance Claim</label>
              <textarea
                id="outcome-claim-text"
                value={claimText}
                onChange={(e) => onChangeClaimText(e.target.value)}
                rows={2}
                className="text-control"
                style={{ width: "100%", fontSize: "0.825rem" }}
                placeholder="State operational hypothesis or outcome (cannot claim hazard mitigation)"
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <label htmlFor="outcome-confidence-select" className="form-label" style={{ margin: 0 }}>Confidence:</label>
                  <select
                    id="outcome-confidence-select"
                    value={evalConfidence}
                    onChange={(e) => onChangeEvalConfidence(e.target.value as "HIGH" | "MEDIUM" | "LOW")}
                    className="select-control"
                    style={{ fontSize: "0.8rem" }}
                  >
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", color: "var(--ds-ink-700, #334155)", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={evalSeriesBreak}
                    onChange={(e) => onChangeEvalSeriesBreak(e.target.checked)}
                  />
                  Series break in period
                </label>
              </div>

              <button
                type="button"
                onClick={() => void onEvaluateOutcome()}
                disabled={loading}
                className="btn btn-primary btn-sm"
              >
                + Record Evaluation (Plane B)
              </button>
            </div>

            <div>
              <h4 style={{ fontSize: "0.85rem", color: "var(--ds-aubergine-900, #1F122B)", margin: "0.5rem 0" }}>
                Recorded Evaluations ({evaluations.length})
              </h4>
              <StateView
                state={
                  loading && evaluations.length === 0
                    ? { kind: "loading" }
                    : evaluations.length === 0
                      ? { kind: "empty", reason: "No Plane B evaluations recorded yet." }
                      : { kind: "ok" }
                }
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", maxHeight: "360px", overflowY: "auto" }}>
                  {evaluations.map((ev) => (
                    <div
                      key={ev.id}
                      style={{
                        background: "var(--ds-ivory-50, #F8FAFC)",
                        border: "1px solid var(--ds-border, #E2E8F0)",
                        borderRadius: "8px",
                        padding: "0.75rem"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 700, fontSize: "0.8rem" }}>{ev.outcomeId}</span>
                        <div className="ds-toolbar-row">
                          {ev.seriesBreak && <Badge tone="warning">SERIES BREAK</Badge>}
                          <PlaneBadge plane="B" showLabel={false} />
                        </div>
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--ds-ink-600, #475569)", marginTop: "0.25rem" }}>
                        Release: <code className="monospace">{ev.releaseId.slice(0, 8)}...</code> | Created: {formatTenantDateTime(ev.createdAt, displayTimezone)}
                      </div>
                      <PermittedClaims claims={ev.permittedClaims} confidence={ev.outcomeConfidence as "HIGH" | "MEDIUM" | "LOW"} />
                    </div>
                  ))}
                </div>
              </StateView>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
