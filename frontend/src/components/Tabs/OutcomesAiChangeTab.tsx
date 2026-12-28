// frontend/src/components/Tabs/OutcomesAiChangeTab.tsx
// Stage 9 Orchestrator for Screens 26–27 (Outcomes Plane B & Governed AI-Change Assessment).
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
  fetchHazards,
  fetchHazardDetail,
  BASELINE_RELEASE_ID
} from "../../api/client";
import { PlaneBadge } from "../PlaneBadge";
import { Badge, Card, PageHeader } from "../ui";
import { OutcomesAdversarialLabPanel } from "./outcomes/OutcomesAdversarialLabPanel";
import { OutcomesPlaneBPanel } from "./outcomes/OutcomesPlaneBPanel";
import { AiChangeAssessmentPanel, type SuggestedHazardRunSummary } from "./outcomes/AiChangeAssessmentPanel";

function fmtOutcomeErr(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : "Operation failed.";
}

function rollingIsoWindow(days: number, notAfter?: string): { periodStart: string; periodEnd: string } {
  // periodEnd is exclusive, so a window may end on `notAfter` itself
  const today = new Date().toISOString().slice(0, 10);
  const end = new Date(`${notAfter && notAfter < today ? notAfter : today}T00:00:00.000Z`);
  const start = new Date(end.getTime() - days * 86_400_000);
  return {
    periodStart: `${start.toISOString().slice(0, 10)}T00:00:00.000Z`,
    periodEnd: `${end.toISOString().slice(0, 10)}T00:00:00.000Z`
  };
}

export interface OutcomesAiChangeTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  tenantName?: string | null;
  displayTimezone?: string | null;
  devTokenEnabled?: boolean;
}

export function OutcomesAiChangeTab({
  currentTenant,
  token,
  tenantName = null,
  displayTimezone = null,
  devTokenEnabled = true
}: OutcomesAiChangeTabProps) {
  const displayTenantName = tenantName || currentTenant.name;

  // Feature flags (default OFF)
  const [planeBEnabled, setPlaneBEnabled] = useState(false);
  const [aiChangeEnabled, setAiChangeEnabled] = useState(false);
  const [loadingFlags, setLoadingFlags] = useState(false);

  // Outcomes state (Screen 26)
  const [outcomeDefs, setOutcomeDefs] = useState<OutcomeDefinitionView[]>([]);
  const [evaluations, setEvaluations] = useState<OutcomeEvaluationView[]>([]);
  const [selectedOutcomeId, setSelectedOutcomeId] = useState("WORKLOAD_SUSTAINABILITY");
  const [evalReleaseId, setEvalReleaseId] = useState(() => (devTokenEnabled ? BASELINE_RELEASE_ID : ""));
  const [claimText, setClaimText] = useState(() =>
    devTokenEnabled ? "Observed 18% improvement in protected focus blocks across the delivery team." : ""
  );
  const [evalConfidence, setEvalConfidence] = useState<"HIGH" | "MEDIUM" | "LOW">("MEDIUM");
  const [evalSeriesBreak, setEvalSeriesBreak] = useState(false);

  // AI Change state (Screen 27)
  const [assessments, setAssessments] = useState<AiWorkDesignAssessmentView[]>([]);
  const [activeAssessmentId, setActiveAssessmentId] = useState<string | null>(null);
  const [suggestedHazardRun, setSuggestedHazardRun] = useState<SuggestedHazardRunSummary | null>(null);

  // New Profile Form
  const [profileTitle, setProfileTitle] = useState(() => (devTokenEnabled ? "Research & Synthesis Agent" : ""));
  const [affectedRoles, setAffectedRoles] = useState(() => (devTokenEnabled ? "Senior Analyst, Coordinator" : ""));
  const [affectedTasks, setAffectedTasks] = useState(() => (devTokenEnabled ? "Precedent synthesis, citation cross-checking" : ""));
  const [automationMode, setAutomationMode] = useState<"ASSIST" | "AUTOMATE_WITH_REVIEW" | "AUTONOMOUS_BOUNDED">("ASSIST");
  const [decisionRights, setDecisionRights] = useState(() =>
    devTokenEnabled ? "Accountable Reviewer retains sole approval authority" : ""
  );

  // Lab & Feedback
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error" | "info";
    title: string;
    details: string;
  } | null>(null);

  const scrollToSection = (id: string) => {
    if (typeof document !== "undefined") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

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
        setSelectedOutcomeId((prev) =>
          prev && defs.some((d) => d.outcomeId === prev) ? prev : defs[0].outcomeId
        );
      }
      setEvaluations(evals);
      setAssessments(assms);
      if (assms.length > 0) {
        setActiveAssessmentId((prev) =>
          prev && assms.some((a) => a.id === prev) ? prev : assms[0].id
        );
      }
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "Could not load outcomes data",
        details: fmtOutcomeErr(err)
      });
    } finally {
      setLoading(false);
    }
  };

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
          setSelectedOutcomeId((prev) =>
            prev && defs.some((d) => d.outcomeId === prev) ? prev : defs[0].outcomeId
          );
        }
        setEvaluations(evals);
        setAssessments(assms);
        if (assms.length > 0) {
          setActiveAssessmentId((prev) =>
            prev && assms.some((a) => a.id === prev) ? prev : assms[0].id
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

  /** `notAfter` asks for a baseline: a result whose period ends by that date. */
  const ensureReleasedArtifactId = async (notAfter?: string): Promise<string> => {
    if (!token) return evalReleaseId;
    if (evalReleaseId) {
      try {
        const existing = await fetchRelease(evalReleaseId, token);
        if (existing && existing.status === "RELEASED" && (!notAfter || existing.periodEnd.slice(0, 10) <= notAfter)) {
          return evalReleaseId;
        }
      } catch {
        // Compile a fresh released artifact below when the baseline was invalidated/superseded
      }
    }
    const { periodStart, periodEnd } = rollingIsoWindow(35, notAfter);
    const compiled = await queryRelease(
      {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: `org:outcomes-plane-b-${Date.now().toString(36)}`,
        periodStart,
        periodEnd,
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
    } catch (err: unknown) {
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
          affectedRoles: affectedRoles.split(",").map((s) => s.trim()).filter(Boolean),
          affectedTasks: affectedTasks.split(",").map((s) => s.trim()).filter(Boolean),
          automationMode,
          decisionRights,
          humanOverride: "Any associate can dismiss AI generation or file an objection",
          monitoringChanges: "Weekly time-budget and review audit",
          throughputAssumptions: "Target 15% reduction in brief review cycle time",
          rolloutDate: new Date().toISOString().slice(0, 10),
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
    const current = assessments.find((a) => a.id === activeAssessmentId);
    if (!current) return;

    setLoading(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {};
      if (targetStage === "DETECT") {
        const baselineId = await ensureReleasedArtifactId(current.profile?.rolloutDate);
        payload.baselineReleaseIds = baselineId ? [baselineId] : [];
      } else if (targetStage === "ATTRIBUTE") {
        if (current.hazardIds.length > 0) {
          payload.hazardIds = current.hazardIds;
        } else {
          const liveHazards = await fetchHazards(token);
          if (liveHazards.length === 0) {
            setFeedback({
              type: "warning",
              title: "Authoritative Plane A Hazard Required",
              details: "Register a Plane A hazard in Hazards & Controls before advancing to ATTRIBUTE."
            });
            return;
          }
          payload.hazardIds = [liveHazards[0].id];
        }
      } else if (targetStage === "CONTROL") {
        if (current.controlIds.length > 0) {
          payload.controlIds = current.controlIds;
        } else {
          const hazardId = current.hazardIds[0] || (await fetchHazards(token))[0]?.id;
          const detail = hazardId ? await fetchHazardDetail(hazardId, token) : null;
          const firstControlId = detail?.controls?.[0]?.id;
          if (!firstControlId) {
            setFeedback({
              type: "warning",
              title: "Authoritative Plane A Control Required",
              details: "Create an approved Plane A control in Hazards & Controls before advancing to CONTROL."
            });
            return;
          }
          payload.controlIds = [firstControlId];
        }
      } else if (targetStage === "VERIFY") {
        payload.verificationRefs = ["evidence:post-rollout-audit"];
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

  const handleAdversarialProhibitedClaim = async () => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    const validOutcomeId =
      outcomeDefs.find((d) => d.outcomeId === selectedOutcomeId)?.outcomeId ||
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
      let target =
        assessments.find((a) => a.id === activeAssessmentId && a.stage !== "CLOSED") ||
        assessments.find((a) => a.stage !== "CLOSED");
      if (!target) {
        const created = await createAiChange(
          {
            title: profileTitle || "Research & Synthesis Agent",
            affectedRoles: affectedRoles.split(",").map((s) => s.trim()).filter(Boolean),
            affectedTasks: affectedTasks.split(",").map((s) => s.trim()).filter(Boolean),
            automationMode,
            decisionRights,
            humanOverride: "Any associate can dismiss AI generation or file an objection",
            monitoringChanges: "Weekly time-budget and review audit",
            throughputAssumptions: "Target 15% reduction in brief review cycle time",
            rolloutDate: new Date().toISOString().slice(0, 10),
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
      const activeAssessment = assessments.find((a) => a.id === activeAssessmentId);
      const baselineId = activeAssessment?.baselineReleaseIds?.[0] || (await ensureReleasedArtifactId());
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

  const openAssessments = assessments.filter((a) => a.stage !== "CLOSED").length;

  return (
    <div className="tab-pane ds-stack" id="outcomes-tab">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Work-Design Outcomes & Governed AI Change"
          description="Strict authority separation: Plane B performance outcomes are measured and evaluated in isolation. Output and productivity metrics never substitute for Plane A psychosocial risk assurance obligations."
          badge={<Badge tone="aubergine">S13 / S14 · PLANE B EXTENSIONS</Badge>}
          actions={
            <div className="ds-toolbar-row">
              <PlaneBadge plane="A" />
              <PlaneBadge plane="B" />
              <Badge tone="neutral">{displayTenantName}</Badge>
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={loading}
                className="btn btn-secondary btn-sm"
              >
                Refresh
              </button>
            </div>
          }
        />

        <div className="ds-kpi-grid" style={{ marginTop: "0.85rem" }}>
          <div className={`ds-kpi-card${planeBEnabled ? "" : " ds-kpi-card--warn"}`}>
            <span className="ds-kpi-label">Flag: outcomes_plane_b</span>
            <span className="ds-kpi-value">{planeBEnabled ? "ENABLED" : "DISABLED"}</span>
            <div style={{ marginTop: "0.35rem" }}>
              <button
                type="button"
                onClick={() => void handleToggleFlag()}
                disabled={loadingFlags || !token}
                className={`btn btn-sm ${planeBEnabled ? "btn-primary" : "btn-secondary"}`}
              >
                {planeBEnabled ? "ENABLED" : "DISABLED"}
              </button>
            </div>
          </div>

          <div className={`ds-kpi-card${aiChangeEnabled ? "" : " ds-kpi-card--warn"}`}>
            <span className="ds-kpi-label">Flag: ai_change_assessment</span>
            <span className="ds-kpi-value">{aiChangeEnabled ? "ENABLED" : "DISABLED"}</span>
            <div style={{ marginTop: "0.35rem" }}>
              <button
                type="button"
                onClick={() => void handleToggleAiChangeFlag()}
                disabled={loadingFlags || !token}
                aria-label={aiChangeEnabled ? "Turn off AI change assessment" : "Turn on AI change assessment"}
                className={`btn btn-sm ${aiChangeEnabled ? "btn-primary" : "btn-secondary"}`}
              >
                {aiChangeEnabled ? "ENABLED" : "DISABLED"}
              </button>
            </div>
          </div>

          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Plane B Evaluations</span>
            <span className="ds-kpi-value">{evaluations.length}</span>
            <span className="ds-kpi-meta">{outcomeDefs.length} outcome definition(s)</span>
          </div>

          <div className="ds-kpi-card">
            <span className="ds-kpi-label">AI Change Assessments</span>
            <span className="ds-kpi-value">{assessments.length}</span>
            <span className="ds-kpi-meta">{openAssessments} open · {assessments.length - openAssessments} closed</span>
          </div>
        </div>
      </Card>

      <nav className="ds-subtabs" aria-label="Outcomes and AI Change sections">
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("outcomes-two-plane")}>
          Two-Plane Boundary
        </button>
        {devTokenEnabled && (
          <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("outcomes-adversarial-lab")}>
            Safeguard Lab
          </button>
        )}
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("outcomes-plane-b")}>
          Outcomes (Plane B) <Badge tone="neutral">{evaluations.length}</Badge>
        </button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("outcomes-ai-change")}>
          AI-Change Assessment <Badge tone="neutral">{assessments.length}</Badge>
        </button>
      </nav>

      <Card
        title="Two-Plane Authority Boundary"
        subtitle="Plane A (Assurance) and Plane B (Work-Design Performance) are enforced in separate schemas, triggers, and APIs."
      >
        <div id="outcomes-two-plane" style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: "260px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.4rem" }}>
              <PlaneBadge plane="A" />
              <strong style={{ fontSize: "0.875rem", color: "var(--ds-aubergine-900, #1E293B)" }}>Assurance &amp; Duty-of-Care Plane</strong>
            </div>
            <p style={{ fontSize: "0.8rem", color: "var(--ds-ink-600, #475569)", lineHeight: 1.45, margin: 0 }}>
              Statutory psychosocial risk duties, authoritative hazards, organizational causes, version-bound controls,
              and tamper-evident cryptographic evidence packages. <strong>Only Plane A can close an assurance obligation.</strong>
            </p>
          </div>

          <div style={{ flex: 1, minWidth: "260px", borderLeft: "1px solid var(--ds-border, #E2E8F0)", paddingLeft: "1.25rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.4rem" }}>
              <PlaneBadge plane="B" />
              <strong style={{ fontSize: "0.875rem", color: "var(--ds-aubergine-900, #1E293B)" }}>Work-Design &amp; Performance Plane</strong>
            </div>
            <p style={{ fontSize: "0.8rem", color: "var(--ds-ink-600, #475569)", lineHeight: 1.45, margin: 0 }}>
              Workload sustainability, focus fragmentation, and AI tool adoption. Governed by feature flags and
              permitted-claim filters. <strong>Plane B output metrics never substitute for hazard elimination.</strong>
            </p>
          </div>
        </div>
      </Card>

      {feedback && (
        <div
          className={`callout-${feedback.type === "success" ? "success" : feedback.type === "warning" ? "alert" : "error"}`}
          role={feedback.type === "error" ? "alert" : "status"}
        >
          <strong>{feedback.title}</strong>
          <p style={{ marginTop: "0.35rem", fontSize: "0.825rem" }}>{feedback.details}</p>
        </div>
      )}

      {devTokenEnabled && (
        <OutcomesAdversarialLabPanel
          loading={loading}
          hasToken={Boolean(token)}
          planeBEnabled={planeBEnabled}
          onTestProhibitedClaim={handleAdversarialProhibitedClaim}
          onTestPrematureClosure={handleAdversarialPrematureClosure}
        />
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(360px, 100%), 1fr))", gap: "1.25rem" }}>
        <OutcomesPlaneBPanel
          planeBEnabled={planeBEnabled}
          loadingFlags={loadingFlags}
          loading={loading}
          outcomeDefs={outcomeDefs}
          evaluations={evaluations}
          selectedOutcomeId={selectedOutcomeId}
          onChangeSelectedOutcomeId={setSelectedOutcomeId}
          evalReleaseId={evalReleaseId}
          onChangeEvalReleaseId={setEvalReleaseId}
          claimText={claimText}
          onChangeClaimText={setClaimText}
          evalConfidence={evalConfidence}
          onChangeEvalConfidence={setEvalConfidence}
          evalSeriesBreak={evalSeriesBreak}
          onChangeEvalSeriesBreak={setEvalSeriesBreak}
          displayTimezone={displayTimezone}
          onTogglePlaneBFlag={handleToggleFlag}
          onEvaluateOutcome={handleEvaluateOutcome}
        />

        <AiChangeAssessmentPanel
          aiChangeEnabled={aiChangeEnabled}
          assessments={assessments}
          activeAssessmentId={activeAssessmentId}
          onSelectAssessmentId={setActiveAssessmentId}
          evaluationsCount={evaluations.length}
          loading={loading}
          suggestedHazardRun={suggestedHazardRun}
          profileTitle={profileTitle}
          onChangeProfileTitle={setProfileTitle}
          affectedRoles={affectedRoles}
          onChangeAffectedRoles={setAffectedRoles}
          affectedTasks={affectedTasks}
          onChangeAffectedTasks={setAffectedTasks}
          automationMode={automationMode}
          onChangeAutomationMode={setAutomationMode}
          decisionRights={decisionRights}
          onChangeDecisionRights={setDecisionRights}
          onAdvanceStage={handleAdvanceStage}
          onSuggestHazards={handleSuggestHazards}
          onCreateAiChange={handleCreateAiChange}
        />
      </div>
    </div>
  );
}
