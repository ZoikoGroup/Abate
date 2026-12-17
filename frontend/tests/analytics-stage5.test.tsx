// frontend/tests/analytics-stage5.test.tsx
// Unit tests for Stage 5 Analytics & Privacy Release screens (Screens 15–17).
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnalyticsOverviewPanel } from "../src/components/Tabs/analytics/AnalyticsOverviewPanel";
import { MetricDetailsPanel } from "../src/components/Tabs/analytics/MetricDetailsPanel";
import { PrivacyReleasePanel } from "../src/components/Tabs/analytics/PrivacyReleasePanel";
import {
  computeRollingWindow,
  defaultCohortRefForOrgs,
  windowDurationDays
} from "../src/components/Tabs/analytics/analyticsHelpers";
import type { MetricDefinition } from "../src/api/client";

(globalThis as unknown as { React: typeof React }).React = React;

const sampleDef: MetricDefinition = {
  id: "BOUNDARY_INTRUSION_SHARE",
  version: 1,
  name: "Boundary Intrusion Share",
  hazard_domain: "Working Time Quality",
  formula_id: "boundaryIntrusionShare",
  contributor_floor: 10,
  min_window_days: 28,
  created_at: "2026-01-01T00:00:00Z"
};

function run() {
  // 1. Rolling window & dynamic cohort default helpers (zero hardcoded UUIDs)
  const win = computeRollingWindow(28, new Date("2026-04-01T12:00:00Z"));
  assert.strictEqual(win.endDate, "2026-04-01");
  assert.strictEqual(win.startDate, "2026-03-04");
  assert.strictEqual(windowDurationDays(win.startDate, win.endDate), 28);
  assert.strictEqual(defaultCohortRefForOrgs([]), "");
  assert.strictEqual(
    defaultCohortRefForOrgs([{ id: "org-abc", tenant_id: "t-1", name: "Core", parent_id: null }]),
    "org:org-abc"
  );

  // 2. AnalyticsOverviewPanel empty state (no fabricated metric definitions)
  const emptyHtml = renderToStaticMarkup(
    React.createElement(AnalyticsOverviewPanel, {
      metricDefs: [],
      organizations: [],
      selectedMetricId: "",
      onChangeMetricId: () => {},
      cohortRef: "",
      onChangeCohortRef: () => {},
      periodStart: "2026-03-04",
      onChangePeriodStart: () => {},
      periodEnd: "2026-04-01",
      onChangePeriodEnd: () => {},
      releaseClass: "CLASS_B",
      onChangeReleaseClass: () => {},
      activeRelease: null,
      lastReleaseId: null,
      loading: false,
      unitLabel: "Unit",
      onCompileRelease: () => {},
      onExportCsv: () => {},
      devTokenEnabled: false
    })
  );
  assert.ok(emptyHtml.includes("No approved metric definitions"));
  assert.ok(!emptyHtml.includes("Reconstruction Lab"), "Sandbox lab must stay hidden when devTokenEnabled is false");

  // 3. AnalyticsOverviewPanel suppressed UNAVAILABLE state never leaks counts
  const suppHtml = renderToStaticMarkup(
    React.createElement(AnalyticsOverviewPanel, {
      metricDefs: [sampleDef],
      organizations: [{ id: "org-1", tenant_id: "t-1", name: "Alpha", parent_id: null }],
      selectedMetricId: sampleDef.id,
      onChangeMetricId: () => {},
      cohortRef: "org:org-1",
      onChangeCohortRef: () => {},
      periodStart: "2026-03-04",
      onChangePeriodStart: () => {},
      periodEnd: "2026-04-01",
      onChangePeriodEnd: () => {},
      releaseClass: "CLASS_B",
      onChangeReleaseClass: () => {},
      activeRelease: { status: "UNAVAILABLE", code: "NOT_AVAILABLE" },
      lastReleaseId: null,
      loading: false,
      unitLabel: "Unit",
      onCompileRelease: () => {},
      onExportCsv: () => {},
      devTokenEnabled: true,
      onTestNine: () => {},
      onTestTen: () => {}
    })
  );
  assert.ok(suppHtml.includes("Not available for this selection"));
  assert.ok(suppHtml.includes("1. Test n = 9 Floor Violation"));
  assert.ok(suppHtml.includes("2. Test n = 10 Valid Release"));

  // 4. AnalyticsOverviewPanel RELEASED state renders STATUS: RELEASED & chart
  const relHtml = renderToStaticMarkup(
    React.createElement(AnalyticsOverviewPanel, {
      metricDefs: [sampleDef],
      organizations: [],
      selectedMetricId: sampleDef.id,
      onChangeMetricId: () => {},
      cohortRef: "org:org-1",
      onChangeCohortRef: () => {},
      periodStart: "2026-03-04",
      onChangePeriodStart: () => {},
      periodEnd: "2026-04-01",
      onChangePeriodEnd: () => {},
      releaseClass: "CLASS_B",
      onChangeReleaseClass: () => {},
      activeRelease: {
        status: "RELEASED",
        releaseId: "rel-123",
        metricId: sampleDef.id,
        metricName: sampleDef.name,
        value: 24.5,
        unit: "percent",
        cohortRef: "org:org-1",
        periodStart: "2026-03-04T00:00:00Z",
        periodEnd: "2026-04-01T00:00:00Z",
        quality: "VALID",
        releasedAt: "2026-04-01T01:00:00Z",
        freshness: "FRESH",
        assuranceLabel: "Plane A Cohort Release"
      },
      lastReleaseId: "rel-123",
      loading: false,
      unitLabel: "Unit",
      onCompileRelease: () => {},
      onExportCsv: () => {},
      devTokenEnabled: false
    })
  );
  assert.ok(relHtml.includes("STATUS: RELEASED"));
  assert.ok(relHtml.includes("24.5%"));

  // 5. MetricDetailsPanel & PrivacyReleasePanel (Screens 16–17)
  const metricHtml = renderToStaticMarkup(
    React.createElement(MetricDetailsPanel, {
      metricDefs: [sampleDef],
      selectedMetricId: sampleDef.id,
      onSelectMetricId: () => {},
      onRecalculate: () => {},
      loading: false
    })
  );
  assert.ok(metricHtml.includes("boundaryIntrusionShare"));
  assert.ok(metricHtml.includes("Idempotency-Key"));

  const privHtml = renderToStaticMarkup(
    React.createElement(PrivacyReleasePanel, {
      onLookupRelease: async () => {},
      activeRelease: null,
      onExportCsv: () => {},
      loading: false
    })
  );
  assert.ok(privHtml.includes("Suppression-Only"));
  assert.ok(privHtml.includes("Inspect Release by ID"));
  assert.ok(!privHtml.toLowerCase().includes("differential privacy"));

  console.log("✔ Stage 5 analytics unit tests PASSED (5 suites).");
}

run();
