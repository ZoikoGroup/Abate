// frontend/src/components/Tabs/OutcomesAiChangeTab.tsx
import { useState, useEffect } from "react";
import {
  ApiError,
  PRESET_TENANTS,
  type OutcomeDefinitionView,
  type OutcomeEvaluationView,
  type AiWorkDesignAssessmentView,
  type AiChangeStage,
  fetchFeatureFlags,
  setFeatureFlag,
  fetchOutcomeDefinitions,
  evaluateOutcome,
  fetchOutcomeEvaluations,
  fetchRelease,
  queryRelease,
  createAiChange,
  fetchAiAssessments,
  advanceAiAssessment,
  suggestAiChangeHazards,
  BASELINE_RELEASE_ID
} from "../../api/client";
import { PlaneBadge } from "../PlaneBadge";
import { PermittedClaims } from "../PermittedClaims";
import { StateView } from "../StateView";

function fmtOutcomeErr(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : "Operation failed.";
}

interface OutcomesAiChangeTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
}

const STAGES: AiChangeStage[] = [
  "REGISTERED",
  "BASELINE",
  "DETECT",
  "ATTRIBUTE",
  "CONTROL",
  "VERIFY",
  "PERFORMANCE_REVIEW",
  "CLOSED"
];

export function OutcomesAiChangeTab({ currentTenant, token }: OutcomesAiChangeTabProps) {
  // Feature flags
  const [planeBEnabled, setPlaneBEnabled] = useState(false);
  const [aiChangeEnabled, setAiChangeEnabled] = useState(false);
  const [loadingFlags, setLoadingFlags] = useState(false);

  // Outcomes state
  const [outcomeDefs, setOutcomeDefs] = useState<OutcomeDefinitionView[]>([]);
  const [evaluations, setEvaluations] = useState<OutcomeEvaluationView[]>([]);
  const [selectedOutcomeId, setSelectedOutcomeId] = useState("WORKLOAD_SUSTAINABILITY");
  const [evalReleaseId, setEvalReleaseId] = useState(BASELINE_RELEASE_ID);
  const [claimText, setClaimText] = useState("Observed 18% improvement in protected focus blocks across the delivery team.");
  const [evalConfidence, setEvalConfidence] = useState<"HIGH" | "MEDIUM" | "LOW">("MEDIUM");
  const [evalSeriesBreak, setEvalSeriesBreak] = useState(false);

  // AI Change state
  const [assessments, setAssessments] = useState<AiWorkDesignAssessmentView[]>([]);
  const [activeAssessmentId, setActiveAssessmentId] = useState<string | null>(null);
  const [suggestedHazardRun, setSuggestedHazardRun] = useState<any | null>(null);

  // New Profile Form
  const [profileTitle, setProfileTitle] = useState("Research & Synthesis Agent");
  const [affectedRoles, setAffectedRoles] = useState("Senior Analyst, Coordinator");
  const [affectedTasks, setAffectedTasks] = useState("Precedent synthesis, citation cross-checking");
  const [automationMode, setAutomationMode] = useState<"ASSIST" | "AUTOMATE_WITH_REVIEW" | "AUTONOMOUS_BOUNDED">("ASSIST");
  const [decisionRights, setDecisionRights] = useState("Accountable Reviewer retains sole approval authority");

  // Lab & Feedback
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error" | "info";
    title: string;
    details: string;
  } | null>(null);

  const loadAll = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [flags, defs, evals, assms] = await Promise.all([
        fetchFeatureFlags(token),
        fetchOutcomeDefinitions(token),
        fetchOutcomeEvaluations(token),
        fetchAiAssessments(token)
      ]);
      setPlaneBEnabled(Boolean(flags.outcomes_plane_b));
      setAiChangeEnabled(Boolean(flags.ai_change_assessment));
      setOutcomeDefs(defs);
      if (defs.length > 0) {
        setSelectedOutcomeId(prev =>
          prev && defs.some(d => d.outcomeId === prev) ? prev : defs[0].outcomeId
        );
      }
      setEvaluations(evals);
      setAssessments(assms);
      if (assms.length > 0) {
        setActiveAssessmentId(prev =>
          prev && assms.some(a => a.id === prev) ? prev : assms[0].id
        );
      }
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "✖ FAILED TO LOAD PHASE 7 DATA",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

  // Initial load
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void Promise.all([
      fetchFeatureFlags(token),
      fetchOutcomeDefinitions(token),
      fetchOutcomeEvaluations(token),
      fetchAiAssessments(token)
    ])
      .then(([flags, defs, evals, assms]) => {
        if (cancelled) return;
        setPlaneBEnabled(Boolean(flags.outcomes_plane_b));
        setAiChangeEnabled(Boolean(flags.ai_change_assessment));
        setOutcomeDefs(defs);
        if (defs.length > 0) {
          setSelectedOutcomeId(prev =>
            prev && defs.some(d => d.outcomeId === prev) ? prev : defs[0].outcomeId
          );
        }
        setEvaluations(evals);
        setAssessments(assms);
        if (assms.length > 0) {
          setActiveAssessmentId(prev =>
            prev && assms.some(a => a.id === prev) ? prev : assms[0].id
          );
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFeedback({
          type: "error",
          title: "✖ FAILED TO LOAD PHASE 7 DATA",
          details: fmtOutcomeErr(err)
        });
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id]);

  const handleToggleFlag = async () => {
    if (!token) return;
    setLoadingFlags(true);
    try {
      const next = !planeBEnabled;
      await setFeatureFlag("outcomes_plane_b", next, token);
      setPlaneBEnabled(next);
      setFeedback({
        type: "success",
        title: `✔ Feature Flag 'outcomes_plane_b' ${next ? "ENABLED" : "DISABLED"}`,
        details: next
          ? "Plane B (Work-Design Outcomes) operations are now active for this tenant."
          : "Plane B writes are disabled. Fail-closed gates active."
      });
      await loadAll();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "✖ Failed to toggle feature flag",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoadingFlags(false);
    }
  };

  const handleToggleAiChangeFlag = async () => {
    if (!token) return;
    setLoadingFlags(true);
    try {
      const next = !aiChangeEnabled;
      await setFeatureFlag("ai_change_assessment", next, token);
      setAiChangeEnabled(next);
      setFeedback({
        type: "success",
        title: `✔ Feature Flag 'ai_change_assessment' ${next ? "ENABLED" : "DISABLED"}`,
        details: next
          ? "AI change assessments can now be registered, advanced and given AI hazard suggestions."
          : "AI change assessment writes are disabled. Fail-closed gates active."
      });
      await loadAll();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "✖ Failed to toggle feature flag",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoadingFlags(false);
    }
  };

  const ensureReleasedArtifactId = async (): Promise<string> => {
    if (!token) return evalReleaseId;
    try {
      const existing = await fetchRelease(evalReleaseId, token);
      if (existing && existing.status === "RELEASED") {
        return evalReleaseId;
      }
    } catch {
      // Fallback below when baseline release was invalidated/superseded
    }
    const compiled = await queryRelease(
      {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: `org:outcomes-plane-b-${Date.now().toString(36)}`,
        periodStart: "2026-01-01T00:00:00.000Z",
        periodEnd: "2026-02-05T00:00:00.000Z",
        releaseClass: "CLASS_B"
      },
      Array.from({ length: 10 }, (_, i) => `emp-plane-b-${i + 1}`),
      token
    );
    if (compiled.status === "RELEASED") {
      setEvalReleaseId(compiled.releaseId);
      return compiled.releaseId;
    }
    return evalReleaseId;
  };

  const handleEvaluateOutcome = async () => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    try {
      const validReleaseId = await ensureReleasedArtifactId();
      const res = await evaluateOutcome(
        {
          outcomeId: selectedOutcomeId,
          outcomeVersion: 1,
          releaseId: validReleaseId,
          comparisonBasis: { method: "PRE_POST_INTERVENTION", windowDays: 28 },
          confounders: { seasonalDeadlineCycle: false },
          seriesBreak: evalSeriesBreak,
          outcomeConfidence: evalConfidence,
          permittedClaims: [claimText],
          evidenceRefs: ["evidence:eval-synthetic-01"]
        },
        token
      );
      setFeedback({
        type: "success",
        title: "✔ PLANE B OUTCOME EVALUATION RECORDED",
        details: `Evaluation ID: ${res.id}. Strict Plane B isolation maintained. Cannot alter Plane A assurance records.`
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({
        type: "error",
        title: "✖ EVALUATION REJECTED",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAiChange = async () => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    try {
      const res = await createAiChange(
        {
          title: profileTitle,
          affectedRoles: affectedRoles.split(",").map(s => s.trim()).filter(Boolean),
          affectedTasks: affectedTasks.split(",").map(s => s.trim()).filter(Boolean),
          automationMode,
          decisionRights,
          humanOverride: "Any associate can dismiss AI generation or file an objection",
          monitoringChanges: "Weekly time-budget and review audit",
          throughputAssumptions: "Target 15% reduction in brief review cycle time",
          rolloutDate: "2026-06-01",
          trainingSupport: "Mandatory human-in-the-loop review calibration"
        },
        token
      );
      setFeedback({
        type: "success",
        title: "✔ AI CHANGE PROFILE & ASSESSMENT REGISTERED",
        details: `Profile: ${res.profile.title} (v${res.profile.version}). Initial stage: ${res.assessment.stage}.`
      });
      await loadAll();
      setActiveAssessmentId(res.assessment.id);
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "✖ PROFILE CREATION FAILED",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

  const handleAdvanceStage = async (targetStage: AiChangeStage) => {
    if (!token || !activeAssessmentId) return;
    const current = assessments.find(a => a.id === activeAssessmentId);
    if (!current) return;

    setLoading(true);
    setFeedback(null);
    try {
      const payload: any = {};
      if (targetStage === "BASELINE") {
        // No extra payload required
      } else if (targetStage === "DETECT") {
        payload.baselineReleaseIds = [BASELINE_RELEASE_ID];
      } else if (targetStage === "ATTRIBUTE") {
        payload.hazardIds = current.hazardIds.length > 0 ? current.hazardIds : ["00000000-0000-4000-a006-000000000001"];
      } else if (targetStage === "CONTROL") {
        payload.controlIds = current.controlIds.length > 0 ? current.controlIds : ["00000000-0000-4000-a007-000000000001"];
      } else if (targetStage === "VERIFY") {
        payload.verificationRefs = ["evidence:post-rollout-audit-2026"];
      }

      const res = await advanceAiAssessment(
        current.id,
        targetStage,
        current.version,
        payload,
        token
      );
      setFeedback({
        type: "success",
        title: `✔ STAGE ADVANCED TO ${res.stage}`,
        details: `Assessment version is now ${res.version}. Stage guards verified.`
      });
      await loadAll();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: `✖ STAGE TRANSITION REJECTED (${targetStage})`,
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

  // Adversarial Lab Handlers
  const handleAdversarialProhibitedClaim = async () => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    const validOutcomeId =
      outcomeDefs.find(d => d.outcomeId === selectedOutcomeId)?.outcomeId ||
      outcomeDefs[0]?.outcomeId ||
      "WORKLOAD_SUSTAINABILITY";

    try {
      const validReleaseId = await ensureReleasedArtifactId();
      await evaluateOutcome(
        {
          outcomeId: validOutcomeId,
          outcomeVersion: 1,
          releaseId: validReleaseId,
          comparisonBasis: { method: "TEST" },
          confounders: {},
          seriesBreak: false,
          outcomeConfidence: "HIGH",
          permittedClaims: ["This AI tool reduces employee stress and mitigates boundary intrusion hazard."],
          evidenceRefs: []
        },
        token
      );
      setFeedback({
        type: "error",
        title: "SECURITY FAILURE: PROHIBITED CLAIM ACCEPTED",
        details: "The system should have rejected claims asserting employee resilience or hazard mitigation."
      });
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 400 || err.code === "VALIDATION")) {
        setFeedback({
          type: "success",
          title: "✔ LAB 2 PASSED: PROHIBITED CLAIM REJECTED (HTTP 400 FAIL-CLOSED)",
          details: `The backend refused this on purpose (Expected 400). Under ZAB-ENG-001, Plane B outcomes cannot claim hazard mitigation: ${fmtOutcomeErr(err)}`
        });
      } else {
        setFeedback({
          type: "error",
          title: "✖ PROHIBITED CLAIM TEST ERROR",
          details: fmtOutcomeErr(err)
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdversarialPrematureClosure = async () => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    try {
      let target = assessments.find(a => a.id === activeAssessmentId && a.stage !== "CLOSED") ||
        assessments.find(a => a.stage !== "CLOSED");
      if (!target) {
        const created = await createAiChange(
          {
            title: profileTitle || "Research & Synthesis Agent",
            affectedRoles: affectedRoles.split(",").map(s => s.trim()).filter(Boolean),
            affectedTasks: affectedTasks.split(",").map(s => s.trim()).filter(Boolean),
            automationMode,
            decisionRights,
            humanOverride: "Any associate can dismiss AI generation or file an objection",
            monitoringChanges: "Weekly time-budget and review audit",
            throughputAssumptions: "Target 15% reduction in brief review cycle time",
            rolloutDate: "2026-06-01",
            trainingSupport: "Mandatory human-in-the-loop review calibration"
          },
          token
        );
        target = created.assessment;
        setActiveAssessmentId(target.id);
        await loadAll();
      }

      await advanceAiAssessment(target.id, "CLOSED", target.version, {}, token);
      setFeedback({
        type: "error",
        title: "SECURITY FAILURE: PREMATURE ASSESSMENT CLOSURE",
        details: "Assessment was closed while stage prerequisites were not met."
      });
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 409 || err.code === "CONFLICT")) {
        setFeedback({
          type: "success",
          title: `✔ LAB 5 PASSED: STAGE GUARD INTEGRITY ENFORCED (HTTP ${err.status})`,
          details: `The backend refused this on purpose (Expected 409). Assessment rejected premature transition to CLOSED: ${fmtOutcomeErr(err)}`
        });
      } else {
        setFeedback({
          type: "error",
          title: "✖ PREMATURE CLOSURE TEST ERROR",
          details: fmtOutcomeErr(err)
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSuggestHazards = async () => {
    if (!token || !activeAssessmentId) return;
    setLoading(true);
    setFeedback(null);
    try {
      const baselineId = activeAssessment?.baselineReleaseIds?.[0] || BASELINE_RELEASE_ID;
      const run = await suggestAiChangeHazards(activeAssessmentId, baselineId, token);
      setSuggestedHazardRun(run);
      setFeedback({
        type: "success",
        title: "✔ AI CANDIDATE HAZARD PROPOSAL GENERATED (DRAFT-ONLY)",
        details: `Run ${run.id.slice(0, 8)}... status: ${run.status}. Proposals require named human review before creating Plane A hazards.`
      });
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "✖ AI HAZARD SUGGESTION FAILED",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

  const activeAssessment = assessments.find(a => a.id === activeAssessmentId);

  return (
    <div className="tab-pane">
      {/* Executive Header Card */}
      <div className="card">
        <div className="card-header">
          <div>
            <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.5rem", alignItems: "center" }}>
              <span className="badge badge-coral">PHASE 7 CERTIFIED</span>
              <span className="badge badge-aubergine">PLANE B EXTENSIONS: OUTCOMES &amp; AI CHANGE</span>
              <PlaneBadge plane="A" />
              <PlaneBadge plane="B" />
              <span className="monospace-badge">{currentTenant.name}</span>
            </div>
            <h3>Work-Design Outcomes & Governed AI Change (Package B7)</h3>
            <p className="card-desc">
              Strict authority separation: Plane B performance outcomes are measured and evaluated in isolation.
              Output and productivity metrics do not substitute for Plane A risk assurance obligations.
            </p>
          </div>

          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.4rem 0.8rem",
                background: planeBEnabled ? "rgba(13, 148, 136, 0.1)" : "rgba(226, 109, 90, 0.1)",
                border: `1px solid ${planeBEnabled ? "#0D9488" : "#E26D5A"}`,
                borderRadius: "6px"
              }}
            >
              <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--graphite)" }}>
                Feature Flag: <code>outcomes_plane_b</code>
              </span>
              <button
                type="button"
                onClick={handleToggleFlag}
                disabled={loadingFlags || !token}
                className={`btn btn-sm ${planeBEnabled ? "btn-primary" : "btn-secondary"}`}
                style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
              >
                {planeBEnabled ? "ENABLED" : "DISABLED"}
              </button>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.4rem 0.8rem",
                background: aiChangeEnabled ? "rgba(13, 148, 136, 0.1)" : "rgba(226, 109, 90, 0.1)",
                border: `1px solid ${aiChangeEnabled ? "#0D9488" : "#E26D5A"}`,
                borderRadius: "6px"
              }}
            >
              <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--graphite)" }}>
                Feature Flag: <code>ai_change_assessment</code>
              </span>
              <button
                type="button"
                onClick={handleToggleAiChangeFlag}
                disabled={loadingFlags || !token}
                aria-label={aiChangeEnabled ? "Turn off AI change assessment" : "Turn on AI change assessment"}
                className={`btn btn-sm ${aiChangeEnabled ? "btn-primary" : "btn-secondary"}`}
                style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
              >
                {aiChangeEnabled ? "ENABLED" : "DISABLED"}
              </button>
            </div>
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="btn btn-secondary btn-sm"
            >
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Two-Plane Invariant Architecture Card */}
      <div
        style={{
          background: "#FFFFFF",
          border: "1px solid #E2E8F0",
          borderRadius: "8px",
          padding: "1rem 1.25rem",
          marginBottom: "1.25rem",
          boxShadow: "0 1px 3px rgba(0,0,0,0.05)"
        }}
      >
        <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: "280px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.4rem" }}>
              <PlaneBadge plane="A" />
              <strong style={{ fontSize: "0.875rem", color: "#1E293B" }}>Assurance &amp; Duty-of-Care Plane</strong>
            </div>
            <p style={{ fontSize: "0.8rem", color: "#64748B", lineHeight: 1.45, margin: 0 }}>
              Statutory psychosocial risk duties, authoritative hazards, organizational causes, version-bound controls,
              and tamper-evident cryptographic evidence packages. <strong>Only Plane A can close an assurance obligation.</strong>
            </p>
          </div>

          <div style={{ width: "1px", background: "#E2E8F0" }}></div>

          <div style={{ flex: 1, minWidth: "280px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.4rem" }}>
              <PlaneBadge plane="B" />
              <strong style={{ fontSize: "0.875rem", color: "#1E293B" }}>Work-Design & Performance Plane</strong>
            </div>
            <p style={{ fontSize: "0.8rem", color: "#64748B", lineHeight: 1.45, margin: 0 }}>
              Workload sustainability, focus fragmentation, and AI tool adoption. Governed by feature flags and
              permitted-claim filters. <strong>Plane B output metrics never substitute for hazard elimination.</strong>
            </p>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`callout-${feedback.type === "success" ? "success" : feedback.type === "warning" ? "alert" : "error"}`}
          style={{ marginBottom: "1.25rem" }}
          role={feedback.type === "error" ? "alert" : "status"}
        >
          <strong>{feedback.title}</strong>
          <p style={{ marginTop: "0.35rem", fontSize: "0.825rem" }}>{feedback.details}</p>
        </div>
      )}

      {/* Phase 7 Adversarial Verification Lab Banner */}
      <div className="lab-banner" style={{ marginBottom: "1.25rem" }}>
        <div className="lab-header">
          <div className="lab-title">
            <span style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: "#38BDF8", boxShadow: "0 0 8px #38BDF8" }}></span>
            <span>Plane Authority Separation & Claim Safeguard Lab (Package B7)</span>
          </div>
          <span className="lab-badge">ZAB-ENG-001 Invariant Enforcement</span>
        </div>
        <p style={{ fontSize: "0.825rem", color: "#CBD5E1", lineHeight: 1.5, margin: "0.25rem 0 1rem 0" }}>
          Verify the architectural boundaries between Plane A and Plane B. Test prohibited claim rejection and ensure
          AI Change workflows cannot be closed without prerequisite assurance evidence.
        </p>

        <div className="lab-grid">
          <button
            type="button"
            onClick={handleAdversarialProhibitedClaim}
            disabled={loading || !token || !planeBEnabled}
            className="lab-card-btn border-rose"
          >
            <div className="lab-btn-title" style={{ color: "#FCA5A5" }}>
              1. Prohibited Claim Injection
            </div>
            <div className="lab-btn-desc">
              Submit evaluation claiming "reduces employee stress and mitigates hazard". Blocked fail-closed.
            </div>
          </button>

          <button
            type="button"
            onClick={handleAdversarialPrematureClosure}
            disabled={loading || !token}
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
      </div>

      {/* Main Grid: Section 1 (Outcomes) & Section 2 (AI Change) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(360px, 100%), 1fr))", gap: "1.25rem" }}>
        {/* Left Column: Domain S13 Outcomes */}
        <div className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", marginBottom: "0.3rem" }}>
                <PlaneBadge plane="B" showLabel={false} />
                <h4 style={{ margin: 0 }}>Work-Design Outcome Evaluations</h4>
              </div>
              <p className="card-desc">
                Evaluate cohort operational performance without claiming individual employee resilience.
              </p>
              <p
                style={{
                  margin: "0.45rem 0 0",
                  padding: "0.45rem 0.65rem",
                  background: "#F8FAFC",
                  border: "1px solid #CBD5E1",
                  borderRadius: "6px",
                  fontSize: "0.78rem",
                  color: "#334155"
                }}
              >
                <strong>Plane B Standing Rule:</strong> These results do not change the status of any risk above.
              </p>
            </div>
          </div>

          {!planeBEnabled ? (
            <div
              style={{
                padding: "1.5rem",
                background: "#FEF2F2",
                border: "1px dashed #FCA5A5",
                borderRadius: "6px",
                textAlign: "center",
                color: "#991B1B"
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: "0.5rem" }}>Plane B Feature Flag Disabled</div>
              <div style={{ fontSize: "0.8rem", marginBottom: "1rem" }}>
                To evaluate work-design outcomes or access Plane B metrics, enable the <code>outcomes_plane_b</code> feature flag above.
              </div>
              <button
                type="button"
                onClick={handleToggleFlag}
                disabled={loadingFlags}
                className="btn btn-primary btn-sm"
              >
                Enable Plane B Now
              </button>
            </div>
          ) : (
            <div>
              {/* Form to submit Outcome Evaluation */}
              <div className="form-group" style={{ marginBottom: "0.75rem" }}>
                <label htmlFor="outcome-metric-select" className="form-label">Outcome Metric Definition</label>
                <select
                  id="outcome-metric-select"
                  value={selectedOutcomeId}
                  onChange={e => setSelectedOutcomeId(e.target.value)}
                  className="select-control"
                  style={{ width: "100%" }}
                >
                  {outcomeDefs.map(d => (
                    <option key={d.id} value={d.outcomeId}>
                      {d.outcomeId} ({d.family}) - {d.unit}{d.isPrototype ? " · shared prototype" : " · this company"}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: "0.75rem" }}>
                <label htmlFor="outcome-release-id" className="form-label">Originating Release Evidence ID</label>
                <input
                  id="outcome-release-id"
                  type="text"
                  value={evalReleaseId}
                  onChange={e => setEvalReleaseId(e.target.value)}
                  className="text-control monospace"
                  style={{ width: "100%" }}
                />
              </div>

              <div className="form-group" style={{ marginBottom: "0.75rem" }}>
                <label htmlFor="outcome-claim-text" className="form-label">Permitted Performance Claim</label>
                <textarea
                  id="outcome-claim-text"
                  value={claimText}
                  onChange={e => setClaimText(e.target.value)}
                  rows={2}
                  className="text-control"
                  style={{ width: "100%", fontSize: "0.825rem" }}
                  placeholder="State operational hypothesis or outcome (cannot claim hazard mitigation)"
                />
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}>
                <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                    <label htmlFor="outcome-confidence-select" className="form-label" style={{ margin: 0 }}>Confidence:</label>
                    <select
                      id="outcome-confidence-select"
                      value={evalConfidence}
                      onChange={e => setEvalConfidence(e.target.value as any)}
                      className="select-control"
                      style={{ fontSize: "0.8rem" }}
                    >
                      <option value="HIGH">HIGH</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="LOW">LOW</option>
                    </select>
                  </div>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", color: "#334155", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={evalSeriesBreak}
                      onChange={e => setEvalSeriesBreak(e.target.checked)}
                    />
                    Series break in period
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleEvaluateOutcome}
                  disabled={loading}
                  className="btn btn-primary btn-sm"
                >
                  + Record Evaluation (Plane B)
                </button>
              </div>

              {/* Recent Evaluations List */}
              <h5 style={{ fontSize: "0.85rem", color: "var(--graphite)", marginTop: "1rem", marginBottom: "0.5rem" }}>
                Recorded Evaluations ({evaluations.length})
              </h5>
              <StateView
                state={
                  loading && evaluations.length === 0
                    ? { kind: "loading" }
                    : evaluations.length === 0
                      ? { kind: "empty", reason: "No Plane B evaluations recorded yet." }
                      : { kind: "ok" }
                }
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", maxHeight: "350px", overflowY: "auto" }}>
                  {evaluations.map(ev => (
                    <div
                      key={ev.id}
                      style={{
                        background: "#F8FAFC",
                        border: "1px solid #E2E8F0",
                        borderRadius: "6px",
                        padding: "0.75rem"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600, fontSize: "0.8rem" }}>{ev.outcomeId}</span>
                        <div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
                          {ev.seriesBreak && <span className="badge badge-warning">SERIES BREAK</span>}
                          <PlaneBadge plane="B" showLabel={false} />
                        </div>
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "#64748B", marginTop: "0.25rem" }}>
                        Release: <code className="monospace">{ev.releaseId.slice(0, 8)}...</code> | Created: {ev.createdAt.slice(0, 10)}
                      </div>
                      <PermittedClaims claims={ev.permittedClaims} confidence={ev.outcomeConfidence as any} />
                    </div>
                  ))}
                </div>
              </StateView>
            </div>
          )}
        </div>

        {/* Right Column: Domain S14 Governed AI Change Workflow */}
        <div className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", marginBottom: "0.3rem" }}>
                <span className="badge badge-coral">DOMAIN S14</span>
                <h4 style={{ margin: 0 }}>Governed AI Work-Design Assessment</h4>
              </div>
              <p className="card-desc">
                8-stage staged lifecycle tracking AI introductions from baseline to verification.
              </p>
            </div>
          </div>

          {/* Assessment Selector when multiple assessments exist */}
          {assessments.length > 1 && (
            <div className="form-group" style={{ marginBottom: "0.75rem" }}>
              <label htmlFor="ai-assessment-select" className="form-label">Active Assessment ({assessments.length})</label>
              <select
                id="ai-assessment-select"
                className="select-control"
                style={{ width: "100%" }}
                value={activeAssessmentId || ""}
                onChange={e => setActiveAssessmentId(e.target.value)}
              >
                {assessments.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.profile?.title || a.id.slice(0, 8)} — Stage: {a.stage} (v{a.version})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Stepper Display for Active Assessment */}
          {activeAssessment ? (
            <div style={{ marginBottom: "1.25rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                <span style={{ fontWeight: 600, fontSize: "0.85rem", color: "#1E293B" }}>
                  {activeAssessment.profile?.title || "AI Change Assessment"}
                </span>
                <span className="badge badge-aubergine">Stage: {activeAssessment.stage}</span>
              </div>

              {/* Side-by-Side Plane A Assurance vs Plane B Performance Summary (Phase 7 §6.1 & §6.2) */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginBottom: "0.75rem" }}>
                <div style={{ background: "#FAF5FF", border: "1px solid #D8B4FE", borderRadius: "6px", padding: "0.55rem 0.7rem", fontSize: "0.76rem", color: "#3B0764" }}>
                  <div style={{ marginBottom: "0.25rem" }}><PlaneBadge plane="A" showLabel={false} /></div>
                  <div><strong>Assurance Obligations:</strong> {activeAssessment.hazardIds.length} hazard(s), {activeAssessment.controlIds.length} control(s)</div>
                  <div style={{ marginTop: "0.2rem", opacity: 0.9 }}>
                    {activeAssessment.stage === "CLOSED" ? "All linked Plane A hazards controlled." : "Assurance obligations remain open until verified closed."}
                  </div>
                </div>
                <div style={{ background: "#F0FDFA", border: "1px solid #99F6E4", borderRadius: "6px", padding: "0.55rem 0.7rem", fontSize: "0.76rem", color: "#134E4A" }}>
                  <div style={{ marginBottom: "0.25rem" }}><PlaneBadge plane="B" showLabel={false} /></div>
                  <div><strong>Performance Outcomes:</strong> {evaluations.length} evaluation(s) recorded</div>
                  <div style={{ marginTop: "0.2rem", opacity: 0.9 }}>
                    These results do not change the status of any risk above.
                  </div>
                </div>
              </div>

              {evaluations.length > 0 && activeAssessment.stage !== "CLOSED" && (
                <div
                  role="note"
                  style={{
                    background: "#FFFBEB",
                    border: "1px solid #F59E0B",
                    borderRadius: "6px",
                    padding: "0.5rem 0.7rem",
                    fontSize: "0.76rem",
                    color: "#78350F",
                    marginBottom: "0.65rem"
                  }}
                >
                  <strong>Two-Plane Co-Display Guard:</strong> Plane B performance improvements are shown alongside open Plane A assurance controls and cannot close or override unresolved hazards.
                </div>
              )}

              {/* Progress Steps (Accessible ordered list with explicit Done / Current / Locked text status) */}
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
                {STAGES.map((s, idx) => {
                  const currentIdx = STAGES.indexOf(activeAssessment.stage);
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

              {/* Stage Transition Control Panel */}
              <div
                style={{
                  marginTop: "1rem",
                  padding: "0.75rem",
                  background: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  borderRadius: "6px"
                }}
              >
                <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "#475569", marginBottom: "0.4rem" }}>
                  Next Stage Guard Requirements:
                </div>
                {activeAssessment.stage === "REGISTERED" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("BASELINE")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
                    Advance to BASELINE
                  </button>
                )}
                {activeAssessment.stage === "BASELINE" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("DETECT")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
                    Advance to DETECT (Pin Baseline Release)
                  </button>
                )}
                {activeAssessment.stage === "DETECT" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("ATTRIBUTE")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
                    Advance to ATTRIBUTE (Link Authoritative Hazard)
                  </button>
                )}
                {activeAssessment.stage === "ATTRIBUTE" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("CONTROL")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
                    Advance to CONTROL (Requires Accepted Cause)
                  </button>
                )}
                {activeAssessment.stage === "CONTROL" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("VERIFY")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
                    Advance to VERIFY (Requires Implemented Control)
                  </button>
                )}
                {activeAssessment.stage === "VERIFY" && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStage("PERFORMANCE_REVIEW")}
                    disabled={loading}
                    className="btn btn-primary btn-sm"
                  >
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
                    <button
                      type="button"
                      onClick={() => handleAdvanceStage("CLOSED")}
                      disabled={loading}
                      className="btn btn-primary btn-sm"
                    >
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
                  <span style={{ fontSize: "0.74rem", color: "#475569" }}>
                    Draft-only AI-change assistant (reads released baseline only):
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSuggestHazards()}
                    disabled={loading}
                    className="btn btn-secondary btn-sm"
                  >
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
            <div style={{ fontSize: "0.8rem", color: "#64748B", marginBottom: "1rem" }}>
              No active AI Work-Design Assessment. Create a profile below to initialize.
            </div>
          )}

          {/* Create New AI Change Profile */}
          <div style={{ borderTop: "1px solid #E2E8F0", paddingTop: "1rem" }}>
            <h5 style={{ fontSize: "0.85rem", color: "var(--graphite)", marginBottom: "0.75rem" }}>
              Register New AI Change Profile
            </h5>

            <div className="form-group" style={{ marginBottom: "0.5rem" }}>
              <label htmlFor="ai-change-title" className="form-label">System / Agent Title</label>
              <input
                id="ai-change-title"
                type="text"
                value={profileTitle}
                onChange={e => setProfileTitle(e.target.value)}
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
                  onChange={e => setAffectedRoles(e.target.value)}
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
                  onChange={e => setAutomationMode(e.target.value as any)}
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
                onChange={e => setAffectedTasks(e.target.value)}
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
                onChange={e => setDecisionRights(e.target.value)}
                className="text-control"
                style={{ width: "100%" }}
              />
            </div>

            <button
              type="button"
              onClick={handleCreateAiChange}
              disabled={loading}
              className="btn btn-primary btn-sm"
              style={{ width: "100%" }}
            >
              + Register AI Profile & Start 8-Stage Assessment
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

