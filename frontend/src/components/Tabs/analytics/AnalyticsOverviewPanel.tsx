// frontend/src/components/Tabs/analytics/AnalyticsOverviewPanel.tsx
// Stage 5, Screen 15 — Released Cohort Analytics (semantic query, visualization, CSV export).
import type { MetricDefinition, Organization, ReleaseView } from "../../../api/client";
import { Badge, Card, MetricBarChart, StateView } from "../../ui";
import { CorrectionBanner } from "../../CorrectionBanner";
import { qualityBadgeTone, windowDurationDays } from "./analyticsHelpers";

export interface AnalyticsOverviewPanelProps {
  metricDefs: MetricDefinition[];
  organizations: Organization[];
  selectedMetricId: string;
  onChangeMetricId: (id: string) => void;
  cohortRef: string;
  onChangeCohortRef: (ref: string) => void;
  periodStart: string;
  onChangePeriodStart: (val: string) => void;
  periodEnd: string;
  onChangePeriodEnd: (val: string) => void;
  releaseClass: "CLASS_A" | "CLASS_B";
  onChangeReleaseClass: (cls: "CLASS_A" | "CLASS_B") => void;
  activeRelease: ReleaseView | null;
  lastReleaseId: string | null;
  loading: boolean;
  unitLabel: string;
  onCompileRelease: () => void | Promise<void>;
  onExportCsv: () => void | Promise<void>;
  devTokenEnabled: boolean;
  onTestNine?: () => void | Promise<void>;
  onTestTen?: () => void | Promise<void>;
  onTestOverlap?: () => void | Promise<void>;
  onTestResidual?: () => void | Promise<void>;
}

export function AnalyticsOverviewPanel({
  metricDefs,
  organizations,
  selectedMetricId,
  onChangeMetricId,
  cohortRef,
  onChangeCohortRef,
  periodStart,
  onChangePeriodStart,
  periodEnd,
  onChangePeriodEnd,
  releaseClass,
  onChangeReleaseClass,
  activeRelease,
  lastReleaseId,
  loading,
  unitLabel,
  onCompileRelease,
  onExportCsv,
  devTokenEnabled,
  onTestNine,
  onTestTen,
  onTestOverlap,
  onTestResidual
}: AnalyticsOverviewPanelProps) {
  const days = windowDurationDays(periodStart, periodEnd);
  const selectedDef = metricDefs.find((d) => d.id === selectedMetricId) || null;
  const minDays = releaseClass === "CLASS_B" ? selectedDef?.min_window_days ?? 28 : 1;
  const windowTooShort = days > 0 && days < minDays;

  return (
    <div className="ds-stack">
      <Card
        title="Compile Released Cohort Metric"
        subtitle="Every query executes through the serialized Privacy Release compiler (POST /api/v2/releases/query). Raw measurement snapshots are never returned."
        actions={<Badge tone="aubergine">Single Read Path</Badge>}
      >
        {metricDefs.length === 0 && !loading ? (
          <StateView state={{ kind: "empty", reason: "No approved metric definitions are published for this tenant yet." }} />
        ) : (
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              void onCompileRelease();
            }}
          >
            <div className="form-group">
              <label htmlFor="analytics-metric-select" className="form-label">Metric Definition</label>
              <select
                id="analytics-metric-select"
                className="form-input"
                value={selectedMetricId}
                onChange={(e) => onChangeMetricId(e.target.value)}
                disabled={metricDefs.length === 0}
              >
                {metricDefs.map((d) => (
                  <option key={`${d.id}-v${d.version}`} value={d.id}>
                    {d.name} (v{d.version})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="analytics-cohort-select" className="form-label">
                Cohort / {unitLabel}
              </label>
              {organizations.length > 0 ? (
                <select
                  id="analytics-cohort-select"
                  className="form-input"
                  value={cohortRef}
                  onChange={(e) => onChangeCohortRef(e.target.value)}
                >
                  {organizations.map((org) => (
                    <option key={org.id} value={`org:${org.id}`}>
                      {org.name} ({org.id.slice(0, 8)}…)
                    </option>
                  ))}
                  {cohortRef && !organizations.some((o) => `org:${o.id}` === cohortRef) && (
                    <option value={cohortRef}>{cohortRef}</option>
                  )}
                </select>
              ) : (
                <input
                  id="analytics-cohort-select"
                  type="text"
                  className="form-input monospace"
                  value={cohortRef}
                  onChange={(e) => onChangeCohortRef(e.target.value)}
                  placeholder="org:<organization-uuid>"
                  required
                />
              )}
            </div>

            <div className="form-group">
              <label htmlFor="analytics-period-start" className="form-label">Period Start (UTC)</label>
              <input
                id="analytics-period-start"
                type="date"
                className="form-input"
                value={periodStart.slice(0, 10)}
                onChange={(e) => onChangePeriodStart(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="analytics-period-end" className="form-label">Period End (UTC)</label>
              <input
                id="analytics-period-end"
                type="date"
                className="form-input"
                value={periodEnd.slice(0, 10)}
                onChange={(e) => onChangePeriodEnd(e.target.value)}
                required
              />
              {days > 0 && (
                <span className="ds-field-hint" style={windowTooShort ? { color: "var(--warning)" } : undefined}>
                  Window length: {days} day(s) {windowTooShort ? `(minimum ${minDays} days for ${releaseClass})` : ""}
                </span>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="analytics-release-class" className="form-label">Release Class</label>
              <select
                id="analytics-release-class"
                className="form-input"
                value={releaseClass}
                onChange={(e) => onChangeReleaseClass(e.target.value as "CLASS_A" | "CLASS_B")}
              >
                <option value="CLASS_B">CLASS_B (Standard Cohort Analytics · ≥28d)</option>
                <option value="CLASS_A">CLASS_A (Operational Window)</option>
              </select>
            </div>

            <div className="button-group" style={{ gridColumn: "1 / -1" }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading || !selectedMetricId || !cohortRef.trim()}
              >
                {loading ? "Compiling Privacy-Safe Release..." : "Compile Privacy-Safe Release"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={loading || !lastReleaseId || activeRelease?.status !== "RELEASED"}
                onClick={() => void onExportCsv()}
              >
                Export CSV (Channel Parity)
              </button>
            </div>
          </form>
        )}
      </Card>

      {devTokenEnabled && (onTestNine || onTestTen || onTestOverlap || onTestResidual) && (
        <Card
          title="Disclosure-Control & Reconstruction Lab (Sandbox)"
          subtitle="Verify that small cohorts, overlapping sets (symmetric diff < 5), and parent/child residuals (< 5) return one uniform UNAVAILABLE shape."
        >
          <div className="ds-toolbar-row">
            {onTestNine && (
              <button type="button" className="btn btn-warning btn-sm" disabled={loading} onClick={() => void onTestNine()}>
                1. Test n = 9 Floor Violation
              </button>
            )}
            {onTestTen && (
              <button type="button" className="btn btn-primary btn-sm" disabled={loading} onClick={() => void onTestTen()}>
                2. Test n = 10 Valid Release
              </button>
            )}
            {onTestOverlap && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={() => void onTestOverlap()}>
                3. Test Overlap Differencing Attack
              </button>
            )}
            {onTestResidual && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={() => void onTestResidual()}>
                4. Test Residual Differencing Attack
              </button>
            )}
          </div>
        </Card>
      )}

      <Card title="Active Release Output" subtitle="Authoritative output from the Privacy Release compiler.">
        {loading && !activeRelease ? (
          <StateView state={{ kind: "loading", message: "Compiling privacy-safe release..." }} />
        ) : !activeRelease ? (
          <StateView state={{ kind: "empty", reason: "Submit a cohort query above to compile or inspect a released artifact." }} />
        ) : activeRelease.status === "UNAVAILABLE" ? (
          <StateView state={{ kind: "suppressed" }} />
        ) : activeRelease.status === "STALE" ? (
          <div className="ds-stack">
            <CorrectionBanner
              revisionNumber={2}
              supersededAt={activeRelease.supersededAt || activeRelease.asOf || ""}
              reason={activeRelease.reason}
              auditRef={`release/${activeRelease.releaseId}`}
            />
            <StateView state={{ kind: "stale", asOf: activeRelease.asOf || activeRelease.supersededAt || "previous cutoff" }} />
          </div>
        ) : (
          <div className="ds-stack">
            <div className="ds-toolbar-row" style={{ justifyContent: "space-between" }}>
              <div>
                <h4 style={{ margin: 0, color: "var(--ds-aubergine-900)" }}>{activeRelease.metricName}</h4>
                <span className="monospace text-sm" style={{ color: "var(--ds-ink-600)" }}>
                  Release ID: {activeRelease.releaseId}
                </span>
              </div>
              <div className="ds-toolbar-row">
                <Badge tone="success">STATUS: RELEASED</Badge>
                <Badge tone={qualityBadgeTone(activeRelease.quality)}>{activeRelease.quality}</Badge>
                <Badge tone="aubergine">Plane {activeRelease.plane === "B" ? "B" : "A"}</Badge>
              </div>
            </div>

            <MetricBarChart
              ariaLabel={`${activeRelease.metricName} released cohort indicator`}
              maxValue={activeRelease.unit === "percent" ? 100 : undefined}
              items={[
                {
                  id: activeRelease.releaseId,
                  label: activeRelease.metricName,
                  value: activeRelease.value,
                  formattedValue:
                    activeRelease.value === null
                      ? undefined
                      : activeRelease.unit === "percent"
                        ? `${activeRelease.value}%`
                        : `${activeRelease.value} ${activeRelease.unit}`,
                  suppressed: activeRelease.value === null,
                  tone: activeRelease.quality === "VALID" ? "aubergine" : "coral"
                }
              ]}
            />

            <dl className="ds-detail-dl">
              <div>
                <dt className="ds-detail-dt">Cohort Ref</dt>
                <dd className="ds-detail-dd monospace text-sm">{activeRelease.cohortRef}</dd>
              </div>
              <div>
                <dt className="ds-detail-dt">Window</dt>
                <dd className="ds-detail-dd monospace text-sm">
                  {activeRelease.periodStart.slice(0, 10)} → {activeRelease.periodEnd.slice(0, 10)}
                </dd>
              </div>
              <div>
                <dt className="ds-detail-dt">Freshness</dt>
                <dd className="ds-detail-dd">{activeRelease.freshness}</dd>
              </div>
              <div>
                <dt className="ds-detail-dt">Assurance Label</dt>
                <dd className="ds-detail-dd text-sm">{activeRelease.assuranceLabel}</dd>
              </div>
            </dl>

            {(activeRelease.interpretation || activeRelease.limits) && (
              <div className="ds-auth-callout" role="note">
                {activeRelease.interpretation && <p className="text-sm">{activeRelease.interpretation}</p>}
                {activeRelease.limits && (
                  <p className="text-sm" style={{ marginTop: "0.25rem", color: "var(--ds-ink-600)" }}>
                    <strong>Limits:</strong> {activeRelease.limits}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
