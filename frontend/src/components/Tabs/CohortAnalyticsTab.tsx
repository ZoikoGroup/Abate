// frontend/src/components/Tabs/CohortAnalyticsTab.tsx
// Stage 5 Orchestrator for Screens 15–17 (aligned with PDF Phase B3):
// - Screen 15: Analytics (AnalyticsOverviewPanel)
// - Screen 16: Metric Details (MetricDetailsPanel)
// - Screen 17: Privacy Release (PrivacyReleasePanel)
import { useEffect, useState } from "react";
import {
  ApiError,
  downloadReleaseCsv,
  fetchMetricDefinitions,
  fetchRelease,
  queryRelease,
  recalculateMetric,
  PRESET_TENANTS,
  type MetricDefinition,
  type Organization,
  type ReleaseView,
  type SemanticQuery,
  type TenantSectorProfile
} from "../../api/client";
import { getSectorVocabulary } from "../../utils/vocabulary";
import { Badge, Card, PageHeader } from "../ui";
import { AnalyticsOverviewPanel } from "./analytics/AnalyticsOverviewPanel";
import { MetricDetailsPanel } from "./analytics/MetricDetailsPanel";
import { PrivacyReleasePanel } from "./analytics/PrivacyReleasePanel";
import { computeRollingWindow, defaultCohortRefForOrgs } from "./analytics/analyticsHelpers";

export type AnalyticsSubView = "analytics" | "metrics" | "privacy";

interface CohortAnalyticsTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  sectorProfile?: TenantSectorProfile | null;
  organizations?: Organization[];
  devTokenEnabled?: boolean;
  initialView?: AnalyticsSubView;
}

export function CohortAnalyticsTab({
  currentTenant,
  token,
  sectorProfile,
  organizations = [],
  devTokenEnabled = true,
  initialView = "analytics"
}: CohortAnalyticsTabProps) {
  const vocab = getSectorVocabulary(sectorProfile);
  const [subView, setSubView] = useState<AnalyticsSubView>(initialView);
  const [metricDefs, setMetricDefs] = useState<MetricDefinition[]>([]);
  const [selectedMetricId, setSelectedMetricId] = useState("");
  const [cohortRef, setCohortRef] = useState(() => defaultCohortRefForOrgs(organizations));
  const [prevTenantId, setPrevTenantId] = useState(currentTenant.id);
  const [periodStart, setPeriodStart] = useState(() => computeRollingWindow(28).startDate);
  const [periodEnd, setPeriodEnd] = useState(() => computeRollingWindow(28).endDate);
  const [releaseClass, setReleaseClass] = useState<"CLASS_A" | "CLASS_B">("CLASS_B");
  const [loading, setLoading] = useState(false);
  const [activeRelease, setActiveRelease] = useState<ReleaseView | null>(null);
  const [releasedTrend, setReleasedTrend] = useState<
    Array<{ releaseId: string; metricName: string; version: number; value: number; unit: string; periodStart: string; periodEnd: string; status: "RELEASED" | "STALE" }>
  >([]);
  const [lastReleaseId, setLastReleaseId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error" | "conflict";
    title: string;
    details: string;
  } | null>(null);

  if (prevTenantId !== currentTenant.id) {
    setPrevTenantId(currentTenant.id);
    setCohortRef("");
    setActiveRelease(null);
    setLastReleaseId(null);
  }

  const effectiveCohortRef = cohortRef || defaultCohortRefForOrgs(organizations);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void fetchMetricDefinitions(token)
      .then((rawDefs) => {
        if (cancelled) return;
        const defs = (Array.isArray(rawDefs) ? rawDefs : []).filter((d) => Boolean(d?.id && d?.name));
        setMetricDefs(defs);
        setSelectedMetricId((prev) => (prev && defs.some((d) => d.id === prev) ? prev : defs[0]?.id || ""));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const reqId = err instanceof ApiError ? ` (Request ID: ${err.requestId})` : "";
        setFeedback({
          type: "error",
          title: "✖ FAILED TO LOAD METRIC DEFINITIONS",
          details: `${err instanceof Error ? err.message : "Could not fetch metric definitions."}${reqId}`
        });
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id]);

  const handleQuery = async (customMembers?: string[], customQueryOverride?: Partial<SemanticQuery>) => {
    if (!token) return;
    const metricId = customQueryOverride?.metricId || selectedMetricId;
    const targetCohort = customQueryOverride?.cohortRef || effectiveCohortRef.trim();
    if (!metricId || !targetCohort) return;

    setLoading(true);
    setFeedback(null);

    const finalStart = customQueryOverride?.periodStart || periodStart;
    const finalEnd = customQueryOverride?.periodEnd || periodEnd;
    const isoStart = finalStart.includes("T") ? finalStart : `${finalStart}T00:00:00.000Z`;
    const isoEnd = finalEnd.includes("T") ? finalEnd : `${finalEnd}T00:00:00.000Z`;
    const activeDef = metricDefs.find((d) => d.id === metricId);

    const query: SemanticQuery = {
      metricId,
      metricVersion: activeDef?.version ?? 1,
      cohortRef: targetCohort,
      periodStart: isoStart,
      periodEnd: isoEnd,
      releaseClass: customQueryOverride?.releaseClass || releaseClass,
      ...customQueryOverride
    };

    try {
      const res = await queryRelease(query, customMembers, token);
      setActiveRelease(res);

      if (res.status === "RELEASED") {
        setLastReleaseId(res.releaseId);
        setReleasedTrend((prev) => {
          const next = prev.filter((item) => item.releaseId !== res.releaseId);
          return [
            ...next,
            {
              releaseId: res.releaseId,
              metricName: res.metricName,
              version: res.version ?? 1,
              value: res.value ?? 0,
              unit: res.unit,
              periodStart: res.periodStart,
              periodEnd: res.periodEnd,
              status: "RELEASED" as const
            }
          ].sort((a, b) => a.periodStart.localeCompare(b.periodStart));
        });
        setFeedback({
          type: "success",
          title: "✔ PRIVACY COMPILER RELEASE APPROVED",
          details: `Release ID ${res.releaseId} compiled successfully. Quality: ${res.quality}. Disclosure controls passed.`
        });
      } else if (res.status === "STALE") {
        setFeedback({
          type: "warning",
          title: "⚠ RELEASE MARKED STALE / SUPERSEDED",
          details: res.reason
        });
      } else {
        setFeedback({
          type: "error",
          title: "✖ RELEASE SUPPRESSED (SAFE UNAVAILABLE)",
          details: `Suppressed releases return uniform status UNAVAILABLE (code: ${res.code}) with zero contributor count or rule failure details leaked to callers.`
        });
      }
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` Request ID: ${err.requestId}` : "";
      setFeedback({
        type: "error",
        title: "✖ QUERY EXECUTION FAILED",
        details: `${err instanceof Error ? err.message : "An error occurred during query execution."}${reqId}`
      });
    } finally {
      setLoading(false);
    }
  };

  const handleLookupRelease = async (releaseId: string) => {
    if (!token) return;
    setLoading(true);
    setFeedback(null);
    try {
      const rel = await fetchRelease(releaseId, token);
      setActiveRelease(rel);
      if (rel.status === "RELEASED") setLastReleaseId(rel.releaseId);
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` (Request ID: ${err.requestId})` : "";
      setFeedback({
        type: "error",
        title: "✖ RELEASE LOOKUP FAILED",
        details: `${err instanceof Error ? err.message : "Could not fetch release."}${reqId}`
      });
    } finally {
      setLoading(false);
    }
  };

  const handleExportCsv = async () => {
    if (!token || !lastReleaseId) return;
    setLoading(true);
    try {
      const csvText = await downloadReleaseCsv(lastReleaseId, token);
      const blob = new Blob([csvText], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `release-${lastReleaseId.slice(0, 8)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback({
        type: "success",
        title: "✔ RELEASE CSV EXPORTED",
        details: `Downloaded aggregate release CSV for ${lastReleaseId}.`
      });
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` Request ID: ${err.requestId}` : "";
      setFeedback({
        type: "error",
        title: "✖ CSV EXPORT FAILED",
        details: `${err instanceof Error ? err.message : "Failed to export release CSV."}${reqId}`
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRecalculate = async () => {
    if (!token || !selectedMetricId) return;
    setLoading(true);
    try {
      const res = await recalculateMetric(selectedMetricId, token);
      setFeedback({
        type: "warning",
        title: "⚠ METRIC RECALCULATION COMPLETED",
        details: `Updated ${res.count ?? 0} stale release record(s) to SUPERSEDED (existing RELEASED artifacts remain unchanged until a source correction).`
      });
      if (lastReleaseId) {
        const updated = await fetchRelease(lastReleaseId, token);
        setActiveRelease(updated);
      }
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` Request ID: ${err.requestId}` : "";
      setFeedback({
        type: "error",
        title: "✖ RECALCULATION FAILED",
        details: `${err instanceof Error ? err.message : "Recalculation failed."}${reqId}`
      });
    } finally {
      setLoading(false);
    }
  };

  const handleTestNine = () =>
    handleQuery(
      Array.from({ length: 9 }, (_, i) => `emp-test-cohort-${i + 1}`),
      { cohortRef: "org:test-cohort-9-floor", metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE" }
    );

  const handleTestTen = () =>
    handleQuery(
      Array.from({ length: 10 }, (_, i) => `emp-test-cohort-${i + 1}`),
      { cohortRef: "org:test-cohort-10-threshold", metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE" }
    );

  const handleTestOverlap = async () => {
    if (!token) return;
    const ten = Array.from({ length: 10 }, (_, i) => `emp-test-cohort-${i + 1}`);
    const offByOne = [...ten.slice(0, 9), "emp-test-target-person"];
    const isoStart = `${periodStart.slice(0, 10)}T00:00:00.000Z`;
    const isoEnd = `${periodEnd.slice(0, 10)}T00:00:00.000Z`;
    setLoading(true);
    try {
      await queryRelease(
        {
          metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: "org:test-cohort-10-threshold",
          periodStart: isoStart,
          periodEnd: isoEnd,
          releaseClass
        },
        ten,
        token
      );
      await handleQuery(offByOne, { cohortRef: "org:test-cohort-differencing-attack", metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE" });
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` Request ID: ${err.requestId}` : "";
      setFeedback({ type: "error", title: "✖ OVERLAP TEST FAILED", details: `${err instanceof Error ? err.message : "Overlap test failed."}${reqId}` });
      setLoading(false);
    }
  };

  const handleTestResidual = async () => {
    if (!token) return;
    const parent = Array.from({ length: 14 }, (_, i) => `emp-residual-cohort-${i + 1}`);
    const child = parent.slice(0, 10);
    const isoStart = `${periodStart.slice(0, 10)}T00:00:00.000Z`;
    const isoEnd = `${periodEnd.slice(0, 10)}T00:00:00.000Z`;
    setLoading(true);
    try {
      await queryRelease(
        {
          metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: "org:test-residual-parent-14",
          periodStart: isoStart,
          periodEnd: isoEnd,
          releaseClass
        },
        parent,
        token
      );
      await handleQuery(child, { cohortRef: "org:test-residual-child-10", metricId: selectedMetricId || "BOUNDARY_INTRUSION_SHARE" });
    } catch (err: unknown) {
      const reqId = err instanceof ApiError ? ` Request ID: ${err.requestId}` : "";
      setFeedback({ type: "error", title: "✖ RESIDUAL TEST FAILED", details: `${err instanceof Error ? err.message : "Residual test failed."}${reqId}` });
      setLoading(false);
    }
  };

  return (
    <div className="tab-pane ds-stack" id="analytics-tab">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Deterministic Cohort Measurement & Privacy Release"
          description="Compile privacy-gated cohort indicators, inspect immutable metric definitions, and look up released artifacts without ever reading protected tables."
          badge={<Badge tone="aubergine">S04 / S06</Badge>}
          actions={
            <span className="ds-badge ds-badge--neutral" data-testid="sector-vocab-pill">
              Scope: {vocab.unit} &bull; {vocab.demandWindow}
            </span>
          }
        />
      </Card>

      {feedback && (
        <div
          className={`feedback-alert ${feedback.type === "success" ? "alert-success" : feedback.type === "warning" ? "alert-warning" : "alert-error"}`}
          role={feedback.type === "error" ? "alert" : "status"}
        >
          <div className="feedback-title">{feedback.title}</div>
          <p className="text-sm">{feedback.details}</p>
        </div>
      )}

      <div className="ds-subtabs" role="tablist" aria-label="Analytics workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={subView === "analytics"}
          className={`ds-subtab-btn${subView === "analytics" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("analytics")}
        >
          Analytics
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "metrics"}
          className={`ds-subtab-btn${subView === "metrics" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("metrics")}
        >
          Metric Details <Badge tone="neutral">{metricDefs.length}</Badge>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "privacy"}
          className={`ds-subtab-btn${subView === "privacy" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("privacy")}
        >
          Privacy Release
        </button>
      </div>

      {subView === "analytics" && (
        <>
          <AnalyticsOverviewPanel
            metricDefs={metricDefs}
            organizations={organizations}
            selectedMetricId={selectedMetricId}
            onChangeMetricId={setSelectedMetricId}
            cohortRef={effectiveCohortRef}
            onChangeCohortRef={setCohortRef}
            periodStart={periodStart}
            onChangePeriodStart={setPeriodStart}
            periodEnd={periodEnd}
            onChangePeriodEnd={setPeriodEnd}
            releaseClass={releaseClass}
            onChangeReleaseClass={setReleaseClass}
            activeRelease={activeRelease}
            lastReleaseId={lastReleaseId}
            loading={loading}
            unitLabel={vocab.unit}
            onCompileRelease={() => handleQuery()}
            onExportCsv={handleExportCsv}
            devTokenEnabled={devTokenEnabled}
            onTestNine={handleTestNine}
            onTestTen={handleTestTen}
            onTestOverlap={handleTestOverlap}
            onTestResidual={handleTestResidual}
          />
          {releasedTrend.length > 0 && (
            <div className="ds-card" style={{ marginTop: "1rem" }} data-testid="released-trend-series-card">
              <div className="card-header">
                <div>
                  <h3 style={{ margin: 0 }}>Released Trend &amp; Series-Break Markers</h3>
                  <p className="card-desc">Reads approved Plane A released values only. Version changes or superseded periods are flagged as series breaks.</p>
                </div>
                <Badge tone="neutral">{releasedTrend.length} released</Badge>
              </div>
              <div style={{ overflowX: "auto" }}>
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Metric</th>
                      <th>Version</th>
                      <th>Released Value</th>
                      <th>Continuity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {releasedTrend.map((pt, idx) => {
                      const prev = idx > 0 ? releasedTrend[idx - 1] : null;
                      const hasSeriesBreak = Boolean(
                        (prev && (prev.version !== pt.version || prev.metricName !== pt.metricName)) ||
                        pt.status === "STALE"
                      );
                      return (
                        <tr key={pt.releaseId}>
                          <td>{pt.periodStart.slice(0, 10)} → {pt.periodEnd.slice(0, 10)}</td>
                          <td>{pt.metricName}</td>
                          <td>v{pt.version}</td>
                          <td><strong>{pt.value}</strong> {pt.unit}</td>
                          <td>
                            {hasSeriesBreak ? (
                              <Badge tone="warning">Series Break</Badge>
                            ) : (
                              <Badge tone="success">Continuous</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {subView === "metrics" && (
        <MetricDetailsPanel
          metricDefs={metricDefs}
          selectedMetricId={selectedMetricId}
          onSelectMetricId={setSelectedMetricId}
          onRecalculate={handleRecalculate}
          loading={loading}
        />
      )}

      {subView === "privacy" && (
        <PrivacyReleasePanel
          onLookupRelease={handleLookupRelease}
          activeRelease={activeRelease}
          onExportCsv={handleExportCsv}
          loading={loading}
        />
      )}
    </div>
  );
}
