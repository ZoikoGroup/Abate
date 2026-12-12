// frontend/tests/components.test.tsx
// Component-level unit tests (Completion Plan Section 7.4):
// Verifies StateView renders all 9 required states safely and sector vocabulary swaps cleanly.

import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StateView, type ViewState } from "../src/components/StateView";
import { DashboardTab } from "../src/components/Tabs/DashboardTab";
import { OperationsTab } from "../src/components/Tabs/OperationsTab";
import { HazardWorkspaceCard } from "../src/components/Tabs/hazards/HazardWorkspaceCard";
import { DataTable } from "../src/components/DataTable";
import { AuditTab } from "../src/components/Tabs/AuditTab";
import { HelpDocsTab } from "../src/components/Tabs/HelpDocsTab";
import { NotificationCenter } from "../src/components/NotificationCenter";
import { formatTenantDateTime } from "../src/utils/datetime";
import { getSectorVocabulary, NEUTRAL_VOCABULARY } from "../src/utils/vocabulary";
import { BASELINE_RELEASE_ID, PRESET_TENANTS, type TenantSectorProfile } from "../src/api/client";

// The test runner compiles JSX with the classic transform; the app build uses the automatic one.
(globalThis as any).React = React;

function run() {
  // 1. All 9 StateView states
  const samples: Array<{ state: ViewState; mustContain: string; mustNotContain?: string[] }> = [
    { state: { kind: "loading" }, mustContain: "Loading secure tenant data" },
    { state: { kind: "empty", reason: "No approved snapshots yet." }, mustContain: "No approved snapshots yet." },
    { state: { kind: "stale", asOf: "2026-11-18T10:00:00Z" }, mustContain: "2026-11-18T10:00:00Z" },
    { state: { kind: "partial", note: "2 connectors syncing" }, mustContain: "2 connectors syncing" },
    {
      state: { kind: "suppressed" },
      mustContain: "Not available for this selection",
      mustNotContain: ["n=", "threshold", "10", "overlap", "floor"]
    },
    { state: { kind: "unauthorized" }, mustContain: "ACCESS DENIED" },
    { state: { kind: "conflict", hint: "Reload entity" }, mustContain: "CONFLICT (409)" },
    {
      state: { kind: "failed", requestId: "req-ops-991", message: "Upstream unavailable" },
      mustContain: "req-ops-991",
      mustNotContain: ["at Object.", "Error:", ".ts:"]
    },
    { state: { kind: "ok" }, mustContain: "ok-child-content" }
  ];

  for (const tc of samples) {
    const html = renderToStaticMarkup(
      React.createElement(StateView, { state: tc.state }, React.createElement("div", null, "ok-child-content"))
    );
    assert.ok(html.includes(tc.mustContain), `StateView(${tc.state.kind}) missing expected text: ${tc.mustContain}`);
    for (const banned of tc.mustNotContain ?? []) {
      assert.ok(!html.toLowerCase().includes(banned.toLowerCase()), `StateView(${tc.state.kind}) leaked banned substring: ${banned}`);
    }
  }

  // 2. Sector vocabulary mapping & neutral fallback
  assert.deepStrictEqual(getSectorVocabulary(null), NEUTRAL_VOCABULARY);

  const genericProfile: TenantSectorProfile = {
    tenantId: "t-generic",
    sectorKey: "GENERIC",
    hasLegalPack: false,
    activePacks: ["generic-core"],
    vocabulary: { ...NEUTRAL_VOCABULARY },
    demandWindows: ["PEAK_WINDOW"],
    claimScope: "General workplace risk",
    enabledSectors: ["GENERIC", "LEGAL", "ACCOUNTING"]
  };
  const genDict = getSectorVocabulary(genericProfile);
  assert.strictEqual(genDict.workItem, "Work Item");
  assert.ok(!JSON.stringify(genDict).toLowerCase().includes("matter"));
  assert.ok(!JSON.stringify(genDict).toLowerCase().includes("partner"));

  const legalDict = getSectorVocabulary({
    ...genericProfile,
    tenantId: "t-legal",
    sectorKey: "LEGAL",
    hasLegalPack: true,
    vocabulary: {
      workItem: "Matter",
      workItems: "Matters",
      unit: "Practice Area",
      demandWindow: "Trial / Closing Window",
      supervisor: "Supervising Partner"
    }
  });
  assert.strictEqual(legalDict.workItem, "Matter");
  assert.strictEqual(legalDict.unit, "Practice Area");

  const acctDict = getSectorVocabulary({
    ...genericProfile,
    tenantId: "t-acct",
    sectorKey: "ACCOUNTING",
    vocabulary: {
      workItem: "Engagement",
      workItems: "Engagements",
      unit: "Service Line",
      demandWindow: "Filing Deadline",
      supervisor: "Engagement Partner"
    }
  });
  assert.strictEqual(acctDict.workItem, "Engagement");
  assert.strictEqual(acctDict.demandWindow, "Filing Deadline");

  // 3. DashboardTab renders health badge and filters workspace tiles by server allowedNav
  const dashHtml = renderToStaticMarkup(
    React.createElement(DashboardTab, {
      health: {
        status: "ok",
        app: "Zoiko Abate",
        version: "1.0.0",
        environment: "test",
        timestamp: "2026-11-24T00:00:00Z",
        constitutionalBoundaries: {},
        database: { mode: "postgres", required: true, ok: true },
        objectStore: { mode: "s3", ok: true, detail: "ok" }
      },
      info: {
        app: "Zoiko Abate",
        version: "1.0.0",
        description: "Organizational work-design and psychosocial-risk infrastructure.",
        architecture: {},
        domains: {}
      },
      tenantInfo: {
        id: PRESET_TENANTS[0].id,
        name: "Apex Legal Partners",
        region: "eu-west-2",
        jurisdiction_config_ref: "legal-uk-sra",
        created_at: "2026-01-01T00:00:00Z"
      },
      sectorProfile: genericProfile,
      allowedNav: ["DASHBOARD", "ORGANIZATIONS", "HAZARD_CONTROL"],
      organizationCount: 2,
      auditCount: 15,
      loading: false,
      errorMsg: null,
      devTokenEnabled: false,
      onNavigate: () => { }
    })
  );
  assert.ok(dashHtml.includes("Platform Dashboard"));
  assert.ok(dashHtml.includes("SYSTEM HEALTHY"));
  assert.ok(dashHtml.includes("Hazards &amp; Control Verification"));
  assert.ok(!dashHtml.includes("Operations &amp; Support Console"), "Disallowed nav tile must not render");

  // 4. OperationsTab renders OIDC Support JWT input when devTokenEnabled is false
  const opsOidcHtml = renderToStaticMarkup(
    React.createElement(OperationsTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      devTokenEnabled: false
    })
  );
  assert.ok(opsOidcHtml.includes("Connect with Support OIDC JWT"), "Hardened OIDC mode must show Support OIDC JWT login");
  assert.ok(!opsOidcHtml.includes("Sign in as support operator"), "Hardened OIDC mode must hide dev support-token button");

  // 5. HazardWorkspaceCard renders expected heading and accessible form controls (E2E regression check)
  const hazardCardHtml = renderToStaticMarkup(
    React.createElement(HazardWorkspaceCard, {
      hazards: [
        {
          id: "00000000-0000-4000-a004-000000000001",
          tenant_id: PRESET_TENANTS[0].id,
          title: "Seeded Boundary Intrusion Hazard",
          disposition: "OPEN",
          version: 1,
          originating_release_id: BASELINE_RELEASE_ID,
          owner_principal_id: "00000000-0000-4000-a001-000000000001",
          created_at: "2026-01-01T00:00:00Z"
        }
      ],
      selectedHazardId: "00000000-0000-4000-a004-000000000001",
      hazardDetail: null,
      token: "dev-token",
      loading: false,
      newHazardTitle: "Test Hazard",
      newOriginatingReleaseId: BASELINE_RELEASE_ID,
      onSelectHazard: () => { },
      onChangeTitle: () => { },
      onChangeReleaseId: () => { },
      onCreateHazard: () => { },
      onDraftAccepted: () => { }
    })
  );
  assert.ok(hazardCardHtml.includes("<h3>Hazard Workspace</h3>"), "HazardWorkspaceCard must render Hazard Workspace heading");
  assert.ok(hazardCardHtml.includes('aria-label="New hazard title"'), "HazardWorkspaceCard must expose New hazard title label");

  // 6. DataTable renders accessible caption, aria-sort, and Load more button
  const tableHtml = renderToStaticMarkup(
    React.createElement(DataTable<{ id: string; name: string }>, {
      caption: "Sample Items",
      columns: [
        { key: "id", header: "ID", sortValue: (r) => r.id, render: (r) => r.id },
        { key: "name", header: "Name", sortValue: (r) => r.name, render: (r) => r.name }
      ],
      rows: [{ id: "1", name: "Alpha" }],
      getRowKey: (r) => r.id,
      state: { kind: "ok" },
      defaultSortKey: "id",
      hasMore: true,
      onLoadMore: () => { }
    })
  );
  assert.ok(tableHtml.includes("Sample Items"), "DataTable must render accessible caption");
  assert.ok(tableHtml.includes('aria-sort="descending"'), "DataTable must expose aria-sort on sorted column");
  assert.ok(tableHtml.includes("Load more"), "DataTable must render Load more button when hasMore=true");

  // 7. AuditTab renders filter toolbar and DataTable
  const auditHtml = renderToStaticMarkup(
    React.createElement(AuditTab, {
      currentTenant: PRESET_TENANTS[0],
      auditEvents: [
        {
          id: 42,
          tenant_id: PRESET_TENANTS[0].id,
          occurred_at: "2026-12-10T10:00:00Z",
          actor_id: "00000000-0000-4000-a001-000000000001",
          command: "organization.create",
          purpose: "TENANT_ADMIN",
          resource_type: "organization",
          resource_id: "00000000-0000-4000-a002-000000000001",
          resource_version: 1,
          result: "SUCCESS",
          evidence_refs: []
        }
      ],
      onRefresh: () => { }
    })
  );
  assert.ok(auditHtml.includes('aria-label="Filter by actor"'), "AuditTab must expose actor filter");
  assert.ok(auditHtml.includes('aria-label="Filter by result"'), "AuditTab must expose result filter");
  assert.ok(auditHtml.includes("organization.create"), "AuditTab must render audit event row");

  // 8. Item 7: en-GB DST time zone formatting (GMT vs BST) with named zone
  const winterLondon = formatTenantDateTime("2026-01-15T10:00:00Z", "Europe/London");
  const summerLondon = formatTenantDateTime("2026-03-29T01:30:00Z", "Europe/London");
  const utcFormatted = formatTenantDateTime("2026-03-29T01:30:00Z", "UTC");
  assert.ok(winterLondon.includes("15/01/2026") && winterLondon.includes("10:00") && winterLondon.includes("GMT"), `Expected UK winter GMT, got: ${winterLondon}`);
  assert.ok(summerLondon.includes("29/03/2026") && summerLondon.includes("02:30") && summerLondon.includes("BST"), `Expected UK spring-forward BST, got: ${summerLondon}`);
  assert.ok(utcFormatted.includes("29/03/2026") && utcFormatted.includes("01:30") && utcFormatted.includes("UTC"), `Expected UTC, got: ${utcFormatted}`);

  // 9. Item 8: HelpDocsTab renders Glossary, What We Never Collect, and self-hosted API Reference
  const helpHtml = renderToStaticMarkup(React.createElement(HelpDocsTab));
  for (const term of ["Release", "Cohort", "Suppressed", "Plane A (Risk Assurance)", "Plane B (Work-Design Outcomes)", "What We Never Collect", "/api/openapi.json"]) {
    assert.ok(helpHtml.includes(term), `HelpDocsTab must include '${term}'`);
  }

  // 10. Item 5: NotificationCenter renders accessible bell button when authenticated
  const notifHtml = renderToStaticMarkup(
    React.createElement(NotificationCenter, { token: "dev-token", displayTimezone: "Europe/London" })
  );
  assert.ok(notifHtml.includes('aria-label="Notifications"'), "NotificationCenter must expose accessible Notifications button");

  console.log("✔ Frontend component unit tests passed (9 StateView states + 3 vocabularies + DashboardTab + OperationsTab OIDC + HazardWorkspaceCard + DataTable + AuditTab + DST TimeZone + HelpDocsTab + NotificationCenter).");
}

run();
