// frontend/tests/admin-ops-stage10.test.tsx
// Unit tests for Stage 10 Tenant Admin, Super Admin, and Operations panels (Screens 28–58).
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TenantAdminTab } from "../src/components/Tabs/TenantAdminTab";
import { TenantAdminAccountPanel } from "../src/components/Tabs/tenant-admin/TenantAdminAccountPanel";
import { TenantAdminLifecyclePanel } from "../src/components/Tabs/tenant-admin/TenantAdminLifecyclePanel";
import { TenantAdminAuditPanel, TenantAdminUsagePanel } from "../src/components/Tabs/tenant-admin/TenantAdminAuditUsagePanel";
import { SuperAdminOverviewPanel } from "../src/components/SuperAdmin/panels/SuperAdminOverviewPanel";
import { SuperAdminAuditPanel, SuperAdminEvidencePanel } from "../src/components/SuperAdmin/panels/SuperAdminAuditEvidencePanel";
import { OperationsTab } from "../src/components/Tabs/OperationsTab";
import { OperationsDossierPanel } from "../src/components/Tabs/operations/OperationsDossierPanel";
import { OperationsSupportLookupPanel } from "../src/components/Tabs/operations/OperationsSupportLookupPanel";
import { PRESET_TENANTS, type AdminOverview, type TenantUsageOverview } from "../src/api/client";

(globalThis as unknown as { React: typeof React }).React = React;

function run() {
  // 1. TenantAdminTab renders Stage 2 PageHeader, KPI strip, and Force RLS badge
  const taHtml = renderToStaticMarkup(
    React.createElement(TenantAdminTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      organizations: [],
      onRefresh: () => {}
    })
  );
  assert.ok(taHtml.includes("Tenant Admin Console"), "Missing Tenant Admin Console heading");
  assert.ok(taHtml.includes("TENANT ISOLATED (FORCE RLS)"), "Missing Force RLS badge");
  assert.ok(taHtml.includes("ds-kpi-grid"), "Missing Stage 2 KPI strip");

  // 2. TenantAdminAccountPanel renders timezone selector and preview
  const accHtml = renderToStaticMarkup(
    React.createElement(TenantAdminAccountPanel, {
      token: null,
      selectedTimezone: "Europe/London",
      onChangeSelectedTimezone: () => {},
      savingTimezone: false,
      previewTimestamp: "2026-04-01T12:00:00.000Z",
      onSaveTimezone: () => {}
    })
  );
  assert.ok(accHtml.includes("Tenant Display Time Zone (en-GB)"));
  assert.ok(accHtml.includes('id="tenant-timezone-select"'));

  // 3. TenantAdminLifecyclePanel renders placeholder retention notice and legal hold/rights forms
  const lifeHtml = renderToStaticMarkup(
    React.createElement(TenantAdminLifecyclePanel, {
      retention: null,
      rightsHistory: [],
      holdRef: "",
      onChangeHoldRef: () => {},
      holdReason: "",
      onChangeHoldReason: () => {},
      rightsSubjectRef: "",
      onChangeRightsSubjectRef: () => {},
      busy: false,
      formatDate: (v) => v || "—",
      onPlaceHold: () => {},
      onSubmitRights: () => {},
      onRequestReleaseHold: () => {}
    })
  );
  assert.ok(lifeHtml.includes("Placeholder Retention Notice"));
  assert.ok(lifeHtml.includes("Place Legal Hold"));
  assert.ok(lifeHtml.includes("Submit Data Subject Rights Request"));

  // 4. TenantAdminAuditPanel and TenantAdminUsagePanel render accessible tables & KPIs
  const auditHtml = renderToStaticMarkup(
    React.createElement(TenantAdminAuditPanel, {
      auditItems: [],
      auditQuery: "",
      onChangeAuditQuery: () => {},
      auditCommand: "",
      onChangeAuditCommand: () => {},
      busy: false,
      formatDate: (v) => v || "—",
      onSearchAudit: () => {}
    })
  );
  assert.ok(auditHtml.includes("Own Tenant Audit Log (Strictly Tenant-Scoped)"));

  const sampleUsage: TenantUsageOverview = {
    tenantId: "t-1",
    aiQuota: {
      window: "CALENDAR_MONTH_UTC",
      windowStart: "2026-04-01T00:00:00.000Z",
      resetAt: "2026-05-01T00:00:00.000Z",
      allAiDisabled: false,
      configuredBudgetCapMinor: 10000,
      totalBudgetMinor: 10000,
      totalSpentMinor: 250,
      totalRemainingMinor: 9750,
      useCases: []
    },
    connections: [
      { id: "c-1", source: "ZoikoTime", state: "ACTIVE", health: "FRESH", lastSuccessAt: "2026-04-01T12:00:00Z", expectedCadenceSeconds: 3600, version: 1 }
    ],
    entitlements: {},
    platformEntitlements: []
  };
  const usageHtml = renderToStaticMarkup(
    React.createElement(TenantAdminUsagePanel, {
      usage: sampleUsage,
      formatDate: (v) => v || "—"
    })
  );
  assert.ok(usageHtml.includes("AI Monthly Budget Cap"));
  assert.ok(usageHtml.includes("ZoikoTime"));

  // 5. SuperAdminOverviewPanel, SuperAdminAuditPanel & SuperAdminEvidencePanel
  const sampleOverview: AdminOverview = {
    operator: "superadmin@zoikoabate.dev",
    role: "SUPER_ADMIN",
    perimeter: "PLATFORM_ONLY",
    counts: {
      totalTenants: 3,
      activeTenants: 2,
      suspendedTenants: 1,
      pendingApprovals: 1,
      pendingOutbox: 0,
      deadLetterCount: 0,
      platformAuditCount: 42
    },
    system: {
      appEnv: "test",
      databaseOk: true,
      databaseRequired: true,
      objectStoreMode: "s3",
      objectStoreOk: true,
      workerState: "RUNNING",
      workerHeartbeatAt: "2026-04-01T12:00:00.000Z"
    },
    sloEvidenceState: "MEASURED",
    slo: {
      generatedAt: "2026-04-01T12:00:00.000Z",
      overall: "MET",
      scope: "PLATFORM",
      window: { from: "2026-04-01T00:00:00.000Z", to: "2026-04-01T12:00:00.000Z", requests: 1200 },
      latency: [],
      slowestRoutes: [],
      availability: {
        requests: 1200,
        serverErrors: 0,
        ratio: 0.9995,
        target: 0.999,
        errorBudget: { allowedFailures: 2, consumed: 0, remaining: 2 },
        status: "MET"
      }
    },
    alerts: []
  };
  const saOverHtml = renderToStaticMarkup(
    React.createElement(SuperAdminOverviewPanel, {
      overview: sampleOverview,
      pendingApprovalCount: 1
    })
  );
  assert.ok(saOverHtml.includes("Platform Overview"));
  assert.ok(saOverHtml.includes("MEASURED (LIVE PG)"));

  const saAuditHtml = renderToStaticMarkup(
    React.createElement(SuperAdminAuditPanel, {
      auditEvents: [],
      auditSearch: "",
      onChangeAuditSearch: () => {},
      auditActionFilter: "",
      onChangeAuditActionFilter: () => {},
      auditExportJson: null,
      busy: false,
      formatDate: (v) => v || "—",
      onSearchAudit: () => {},
      onExportAudit: () => {}
    })
  );
  assert.ok(saAuditHtml.includes("Immutable Platform Audit Log"));

  const saEvHtml = renderToStaticMarkup(
    React.createElement(SuperAdminEvidencePanel, {
      dossier: null
    })
  );
  assert.ok(saEvHtml.includes("Read-only view"), "Super Admin dossier view must remain strictly read-only");
  assert.ok(saEvHtml.includes("no admin button may ratify it"));

  // 6. OperationsTab, OperationsDossierPanel & OperationsSupportLookupPanel
  const opsHtml = renderToStaticMarkup(
    React.createElement(OperationsTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      devTokenEnabled: false
    })
  );
  assert.ok(opsHtml.includes("Operations, Support &amp; System Status"));
  assert.ok(opsHtml.includes("ZERO IMPERSONATION"));
  assert.ok(opsHtml.includes("Tenant: Diagnostic Receipt for Support"));

  const dossierHtml = renderToStaticMarkup(
    React.createElement(OperationsDossierPanel, {
      dossier: {
        status: "READY FOR REVIEW",
        commitSha: "abcdef1234567890",
        totalChecksPassed: 250,
        defects: { p0FailedSuites: 0 },
        testSuites: [{ status: "PASS", failed: 0 }]
      },
      formatDate: (v) => v || "—"
    })
  );
  assert.ok(dossierHtml.includes("Release Evidence Dossier Gates (P0 = 0 Check)"));
  assert.ok(dossierHtml.includes("PENDING HUMAN SIGN-OFF"));

  const lookupHtml = renderToStaticMarkup(
    React.createElement(OperationsSupportLookupPanel, {
      errors: [],
      requestId: "",
      onChangeRequestId: () => {},
      requestRecord: null,
      receiptText: "",
      onChangeReceiptText: () => {},
      busy: false,
      formatDate: (v) => v || "—",
      onLookup: () => {},
      onVerify: () => {}
    })
  );
  assert.ok(lookupHtml.includes("Verify signature"));
  assert.ok(lookupHtml.includes("Look up request"));

  console.log("✔ Stage 10 Administration & Operations unit tests PASSED (6 suites).");
}

run();
