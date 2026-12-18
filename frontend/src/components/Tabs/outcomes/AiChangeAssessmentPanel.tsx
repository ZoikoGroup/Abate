// frontend/src/components/Tabs/outcomes/AiChangeAssessmentPanel.tsx
// Stage 9, Screen 27 — Governed AI Work-Design Assessment (8-stage lifecycle with Plane A closure guard).
import type { AiChangeStage, AiWorkDesignAssessmentView } from "../../../api/client";
import { PlaneBadge } from "../../PlaneBadge";
import { Badge, Card } from "../../ui";
import { AI_CHANGE_STAGES } from "./outcomesConstants";

export interface SuggestedHazardRunSummary {
  status: string;
  output?: { title?: string } | null;
}

export interface AiChangeAssessmentPanelProps {
  aiChangeEnabled: boolean;
  assessments: AiWorkDesignAssessmentView[];
  activeAssessmentId: string | null;
  onSelectAssessmentId: (id: string) => void;
  evaluationsCount: number;
  loading: boolean;
  suggestedHazardRun: SuggestedHazardRunSummary | null;
  profileTitle: string;
  onChangeProfileTitle: (v: string) => void;
  affectedRoles: string;
  onChangeAffectedRoles: (v: string) => void;
  affectedTasks: string;
  onChangeAffectedTasks: (v: string) => void;
  automationMode: "ASSIST" | "AUTOMATE_WITH_REVIEW" | "AUTONOMOUS_BOUNDED";
  onChangeAutomationMode: (v: "ASSIST" | "AUTOMATE_WITH_REVIEW" | "AUTONOMOUS_BOUNDED") => void;
  decisionRights: string;
  onChangeDecisionRights: (v: string) => void;
  onAdvanceStage: (targetStage: AiChangeStage) => void | Promise<void>;
  onSuggestHazards: () => void | Promise<void>;
  onCreateAiChange: () => void | Promise<void>;
}

export function AiChangeAssessmentPanel({
  aiChangeEnabled,
  assessments,
  activeAssessmentId,
  onSelectAssessmentId,
  evaluationsCount,
  loading,
  suggestedHazardRun,
  profileTitle,
  onChangeProfileTitle,
  affectedRoles,
  onChangeAffectedRoles,
  affectedTasks,
  onChangeAffectedTasks,
  automationMode,
  onChangeAutomationMode,
  decisionRights,
  onChangeDecisionRights,
  onAdvanceStage,
  onSuggestHazards,
  onCreateAiChange
}: AiChangeAssessmentPanelProps) {
  const activeAssessment = assessments.find((a) => a.id === activeAssessmentId);

  return (
    <Card
      title="Governed AI Work-Design Assessment"
      subtitle="8-stage staged lifecycle tracking AI introductions from baseline through Plane A verification and closure."
      actions={
        <div className="ds-toolbar-row">
          <Badge tone={aiChangeEnabled ? "success" : "warning"}>
            {aiChangeEnabled ? "Flag: Enabled" : "Flag: Disabled"}
          </Badge>
          <Badge tone="coral">DOMAIN S14</Badge>
        </div>
      }
    >
      <div id="outcomes-ai-change" className="ds-stack">
        {assessments.length > 1 && (
          <div className="form-group">
            <label htmlFor="ai-assessment-select" className="form-label">Active Assessment ({assessments.length})</label>
            <select
              id="ai-assessment-select"
              className="select-control"
              style={{ width: "100%" }}
              value={activeAssessmentId || ""}
              onChange={(e) => onSelectAssessmentId(e.target.value)}
            >
              {assessments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.profile?.title || a.id.slice(0, 8)} — Stage: {a.stage} (v{a.version})
                </option>
              ))}
            </select>
          </div>
        )}

        {activeAssessment ? (
          <div className="ds-stack">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <span style={{ fontWeight: 700, fontSize: "0.875rem", color: "var(--ds-aubergine-900, #1F122B)" }}>
                {activeAssessment.profile?.title || "AI Change Assessment"}
              </span>
              <Badge tone="aubergine">Stage: {activeAssessment.stage}</Badge>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <div style={{ background: "#FAF5FF", border: "1px solid #D8B4FE", borderRadius: "8px", padding: "0.6rem 0.75rem", fontSize: "0.76rem", color: "#3B0764" }}>
                <div style={{ marginBottom: "0.25rem" }}><PlaneBadge plane="A" showLabel={false} /></div>
                <div><strong>Assurance Obligations:</strong> {activeAssessment.hazardIds.length} hazard(s), {activeAssessment.controlIds.length} control(s)</div>
                <div style={{ marginTop: "0.2rem" }}>
                  {activeAssessment.stage === "CLOSED"
                    ? "All linked Plane A hazards controlled."
                    : "Assurance obligations remain open until verified closed."}
                </div>
              </div>
              <div style={{ background: "#F0FDFA", border: "1px solid #99F6E4", borderRadius: "8px", padding: "0.6rem 0.75rem", fontSize: "0.76rem", color: "#134E4A" }}>
                <div style={{ marginBottom: "0.25rem" }}><PlaneBadge plane="B" showLabel={false} /></div>
                <div><strong>Performance Outcomes:</strong> {evaluationsCount} evaluation(s) recorded</div>
                <div style={{ marginTop: "0.2rem" }}>
                  These results do not change the status of any risk above.
                </div>
              </div>
            </div>

            {evaluationsCount > 0 && activeAssessment.stage !== "CLOSED" && (
              <div
                role="note"
                style={{
                  background: "#FFFBEB",
                  border: "1px solid #F59E0B",
                  borderRadius: "6px",
                  padding: "0.5rem 0.7rem",
                  fontSize: "0.76rem",
                  color: "#78350F"
                }}
              >
                <strong>Two-Plane Co-Display Guard:</strong> Plane B performance improvements are shown alongside open Plane A assurance controls and cannot close or override unresolved hazards.
              </div>
            )}

            <ol
              aria-label="AI work-design assessment stages"
              style={{
                display: "flex",
                gap: "0.3rem",
                background: "#F1F5F9",
                padding: "0.4rem",
                borderRadius: "6px",
                overflowX: "auto",
                listStyle: "none",
                margin: 0
              }}
            >
              {AI_CHANGE_STAGES.map((s, idx) => {
                const currentIdx = AI_CHANGE_STAGES.indexOf(activeAssessment.stage);
                const isDone = idx < currentIdx || (activeAssessment.stage === "CLOSED" && idx === currentIdx);
                const isCurrent = idx === currentIdx && activeAssessment.stage !== "CLOSED";
                const statusLabel = isDone ? "Done" : isCurrent ? "Current" : "Locked";
                return (
                  <li
                    key={s}
                    aria-current={isCurrent ? "step" : undefined}
                    style={{
                      flex: 1,
                      minWidth: "82px",
                      textAlign: "center",
                      padding: "0.35rem 0.25rem",
                      borderRadius: "4px",
                      fontSize: "0.65rem",
                      fontWeight: isCurrent ? 700 : 500,
                      background: isCurrent ? "#3B1F3A" : isDone ? "#0F766E" : "#E2E8F0",
                      color: isCurrent || isDone ? "#FFFFFF" : "#334155"
                    }}
                  >
                    <div>{s}</div>
                    <div style={{ fontSize: "0.6rem", opacity: 0.9, marginTop: "0.15rem" }}>
                      {statusLabel}
                    </div>
                  </li>
                );
              })}
            </ol>

            <div
              style={{
                padding: "0.75rem",
                background: "var(--ds-ivory-50, #F8FAFC)",
                border: "1px solid var(--ds-border, #E2E8F0)",
                borderRadius: "8px"
              }}
            >
              <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--ds-ink-600, #475569)", marginBottom: "0.4rem" }}>
                Next Stage Guard Requirements:
              </div>
              {activeAssessment.stage === "REGISTERED" && (
                <button type="button" onClick={() => void onAdvanceStage("BASELINE")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to BASELINE
                </button>
              )}
              {activeAssessment.stage === "BASELINE" && (
                <button type="button" onClick={() => void onAdvanceStage("DETECT")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to DETECT (Pin Baseline Release)
                </button>
              )}
              {activeAssessment.stage === "DETECT" && (
                <button type="button" onClick={() => void onAdvanceStage("ATTRIBUTE")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to ATTRIBUTE (Link Authoritative Hazard)
                </button>
              )}
              {activeAssessment.stage === "ATTRIBUTE" && (
                <button type="button" onClick={() => void onAdvanceStage("CONTROL")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to CONTROL (Requires Accepted Cause)
                </button>
              )}
              {activeAssessment.stage === "CONTROL" && (
                <button type="button" onClick={() => void onAdvanceStage("VERIFY")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to VERIFY (Requires Implemented Control)
                </button>
              )}
              {activeAssessment.stage === "VERIFY" && (
                <button type="button" onClick={() => void onAdvanceStage("PERFORMANCE_REVIEW")} disabled={loading} className="btn btn-primary btn-sm">
                  Advance to PERFORMANCE_REVIEW
                </button>
              )}
              {activeAssessment.stage === "PERFORMANCE_REVIEW" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <div
                    style={{
                      padding: "0.45rem 0.65rem",
                      background: "#FFFFFF",
                      border: "1px solid #CBD5E1",
                      borderRadius: "4px",
                      fontSize: "0.78rem",
                      color: "#334155"
                    }}
                  >
                    These results do not change the status of any risk above. Closing requires all linked Plane A hazards to be controlled or verified closed.
                  </div>
                  <button type="button" onClick={() => void onAdvanceStage("CLOSED")} disabled={loading} className="btn btn-primary btn-sm">
                    Close Assessment (Enforces All Hazards Controlled)
                  </button>
                </div>
              )}
              {activeAssessment.stage === "CLOSED" && (
                <div style={{ color: "#059669", fontWeight: 600, fontSize: "0.8rem" }}>
                  ✔ Assessment Fully Verified and Closed.
                </div>
              )}

              <div style={{ marginTop: "0.6rem", paddingTop: "0.6rem", borderTop: "1px dashed #CBD5E1", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.74rem", color: "var(--ds-ink-600, #475569)" }}>
                  Draft-only AI-change assistant (reads released baseline only):
                </span>
                <button type="button" onClick={() => void onSuggestHazards()} disabled={loading} className="btn btn-secondary btn-sm">
                  Suggest Candidate Hazards (AI Draft)
                </button>
              </div>
              {suggestedHazardRun && (
                <div style={{ marginTop: "0.5rem", padding: "0.5rem 0.65rem", background: "#EEF2FF", border: "1px solid #C7D2FE", borderRadius: "4px", fontSize: "0.76rem", color: "#312E81" }}>
                  <strong>AI Draft Proposal ({suggestedHazardRun.status}):</strong>{" "}
                  {suggestedHazardRun.output?.title || "Candidate work-design hazard draft generated — requires human review."}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: "0.8rem", color: "var(--ds-ink-600, #475569)" }}>
            No active AI Work-Design Assessment. Create a profile below to initialize.
          </div>
        )}

        <div style={{ borderTop: "1px solid var(--ds-border, #E2E8F0)", paddingTop: "1rem" }}>
          <h4 style={{ fontSize: "0.85rem", color: "var(--ds-aubergine-900, #1F122B)", margin: "0 0 0.75rem 0" }}>
            Register New AI Change Profile
          </h4>

          <div className="form-group" style={{ marginBottom: "0.5rem" }}>
            <label htmlFor="ai-change-title" className="form-label">System / Agent Title</label>
            <input
              id="ai-change-title"
              type="text"
              value={profileTitle}
              onChange={(e) => onChangeProfileTitle(e.target.value)}
              className="text-control"
              style={{ width: "100%" }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginBottom: "0.5rem" }}>
            <div className="form-group">
              <label htmlFor="ai-change-roles" className="form-label">Affected Roles</label>
              <input
                id="ai-change-roles"
                type="text"
                value={affectedRoles}
                onChange={(e) => onChangeAffectedRoles(e.target.value)}
                className="text-control"
                style={{ width: "100%" }}
                placeholder="Senior Analyst, Coordinator"
              />
            </div>

            <div className="form-group">
              <label htmlFor="ai-change-mode" className="form-label">Automation Mode</label>
              <select
                id="ai-change-mode"
                value={automationMode}
                onChange={(e) => onChangeAutomationMode(e.target.value as "ASSIST" | "AUTOMATE_WITH_REVIEW" | "AUTONOMOUS_BOUNDED")}
                className="select-control"
                style={{ width: "100%" }}
              >
                <option value="ASSIST">ASSIST (Human Active)</option>
                <option value="AUTOMATE_WITH_REVIEW">AUTOMATE_WITH_REVIEW</option>
                <option value="AUTONOMOUS_BOUNDED">AUTONOMOUS_BOUNDED</option>
              </select>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: "0.75rem" }}>
            <label htmlFor="ai-change-tasks" className="form-label">Affected Tasks</label>
            <input
              id="ai-change-tasks"
              type="text"
              value={affectedTasks}
              onChange={(e) => onChangeAffectedTasks(e.target.value)}
              className="text-control"
              style={{ width: "100%" }}
            />
          </div>

          <div className="form-group" style={{ marginBottom: "0.75rem" }}>
            <label htmlFor="ai-change-rights" className="form-label">Decision Rights Boundary</label>
            <input
              id="ai-change-rights"
              type="text"
              value={decisionRights}
              onChange={(e) => onChangeDecisionRights(e.target.value)}
              className="text-control"
              style={{ width: "100%" }}
            />
          </div>

          <button
            type="button"
            onClick={() => void onCreateAiChange()}
            disabled={loading}
            className="btn btn-primary btn-sm"
            style={{ width: "100%" }}
          >
            + Register AI Profile &amp; Start 8-Stage Assessment
          </button>
        </div>
      </div>
    </Card>
  );
}
