// frontend/tests/workspace-stage4.test.tsx
// Unit tests for Stage 4 Workspace screens (Screens 9–14).
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardTab } from "../src/components/Tabs/DashboardTab";
import { OrganizationsTab } from "../src/components/Tabs/OrganizationsTab";
import { ConnectionsPanel } from "../src/components/Tabs/workspace/ConnectionsPanel";
import { ConnectionDetailsPanel } from "../src/components/Tabs/workspace/ConnectionDetailsPanel";
import { IngestionHistoryPanel } from "../src/components/Tabs/workspace/IngestionHistoryPanel";
import { WorkLedgerPanel } from "../src/components/Tabs/workspace/WorkLedgerPanel";
import { buildOrgHierarchy, classifyReceiptOutcome, deriveFreshnessQuality } from "../src/components/Tabs/workspace/workspaceHelpers";
import { PRESET_TENANTS, type Connection, type IngestReceipt, type LateCorrectionRecord, type SourceContract, type WorkFact } from "../src/api/client";

(globalThis as unknown as { React: typeof React }).React = React;

const sampleContract: SourceContract = {
  id: "c-1",
  tenant_id: "t-1",
  source: "ZoikoTime",
  version: "1.0.0",
  contract_hash: "abcdef0123456789abcdef0123456789",
  status: "ACTIVE"
};

const freshConn: Connection = {
  id: "conn-1",
  tenant_id: "t-1",
  source: "ZoikoTime",
  contract_id: "c-1",
  state: "ACTIVE",
  last_success_at: "2026-03-10T12:00:00Z",
  expected_cadence_seconds: 3600,
  health: "FRESH"
};

const staleConn: Connection = {
  ...freshConn,
  id: "conn-2",
  source: "CalendarCadence",
  health: "STALE"
};

function run() {
  // 1. Freshness quality derivation (Screen 9)
  assert.strictEqual(deriveFreshnessQuality([], 0, false).state, "NOT_APPLICABLE");
  assert.strictEqual(deriveFreshnessQuality([], 0, true).state, "INSUFFICIENT_DATA");
  assert.strictEqual(deriveFreshnessQuality([freshConn], 0, true).state, "VALID");
  assert.strictEqual(deriveFreshnessQuality([{ ...freshConn, health: "DELAYED" }], 0, true).state, "PARTIAL");
  assert.strictEqual(deriveFreshnessQuality([freshConn, staleConn], 0, true).state, "STALE");
  assert.strictEqual(deriveFreshnessQuality([freshConn], 1, true).state, "STALE");

  // 2. DashboardTab loading, error, fail-closed allowedNav, and recent audit rendering
  const dashLoading = renderToStaticMarkup(
    React.createElement(DashboardTab, {
      health: null,
      info: null,
      tenantInfo: null,
      sectorProfile: null,
      allowedNav: null,
      organizationCount: 0,
      auditCount: 0,
      loading: true,
      errorMsg: null,
      devTokenEnabled: false,
      onNavigate: () => {}
    })
  );
  assert.ok(dashLoading.includes("Loading secure tenant data"));

  const dashClosed = renderToStaticMarkup(
    React.createElement(DashboardTab, {
      health: { status: "ok", app: "Zoiko Abate", version: "1.0.0", environment: "test", timestamp: "2026-03-10T00:00:00Z", constitutionalBoundaries: {} },
      info: null,
      tenantInfo: null,
      sectorProfile: null,
      allowedNav: null,
      organizationCount: 0,
      auditCount: 0,
      loading: false,
      errorMsg: null,
      devTokenEnabled: false,
      onNavigate: () => {}
    })
  );
  assert.ok(!dashClosed.includes("Hazards &amp; Control Verification"), "DashboardTab must fail closed when allowedNav is null");

  // 3. Organization hierarchy tree builder (Screen 10) — handles nesting + cycles safely
  const tree = buildOrgHierarchy([
    { id: "child-1", tenant_id: "t-1", name: "Beta Team", parent_id: "root-1" },
    { id: "root-1", tenant_id: "t-1", name: "Alpha Division", parent_id: null },
    { id: "cyc-a", tenant_id: "t-1", name: "Cycle A", parent_id: "cyc-b" },
    { id: "cyc-b", tenant_id: "t-1", name: "Cycle B", parent_id: "cyc-a" }
  ]);
  assert.strictEqual(tree.length, 4);
  assert.strictEqual(tree[0].org.id, "root-1");
  assert.strictEqual(tree[0].depth, 0);
  assert.strictEqual(tree[1].org.id, "child-1");
  assert.strictEqual(tree[1].depth, 1);

  const orgEmptyHtml = renderToStaticMarkup(
    React.createElement(OrganizationsTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      organizations: [],
      canViewMemberships: false,
      onRefresh: () => {}
    })
  );
  assert.ok(orgEmptyHtml.includes("No organization units registered yet"));

  const orgHtml = renderToStaticMarkup(
    React.createElement(OrganizationsTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      organizations: [{ id: "root-1", tenant_id: "t-1", name: "Alpha Division", parent_id: null }],
      canViewMemberships: false,
      onRefresh: () => {}
    })
  );
  assert.ok(orgHtml.includes("TENANT_ADMIN"));

  // 4. ConnectionsPanel & ConnectionDetailsPanel (Screens 11–12)
  const connHtml = renderToStaticMarkup(
    React.createElement(ConnectionsPanel, {
      connections: [freshConn, staleConn],
      contracts: [sampleContract],
      selectedContractId: "c-1",
      onChangeContractId: () => {},
      newCadenceSeconds: "3600",
      onChangeCadenceSeconds: () => {},
      onRegisterConnection: () => {},
      onToggleState: () => {},
      onInspectDetails: () => {},
      actionLoading: null,
      loading: false
    })
  );
  assert.ok(connHtml.includes("Freshness Warning"));
  assert.ok(connHtml.includes("never treated as zero work activity"));

  const detailHtml = renderToStaticMarkup(
    React.createElement(ConnectionDetailsPanel, {
      connections: [freshConn],
      selectedConnectionId: "conn-1",
      onSelectConnectionId: () => {},
      contracts: [sampleContract],
      receipts: [],
      onToggleState: () => {},
      actionLoading: null
    })
  );
  assert.ok(detailHtml.includes("Allowed Source Fields"));
  assert.ok(detailHtml.includes("subjectRef (pseudonymized)"));
  assert.ok(detailHtml.includes("keystrokes"));

  // 5. IngestionHistoryPanel receipt outcome classification (Screen 13)
  const baseRec: IngestReceipt = {
    id: "r-1",
    tenant_id: "t-1",
    connection_id: "conn-1",
    batch_id: "b-1",
    accepted: 0,
    duplicate: 0,
    rejected: 0,
    conflicted: 0,
    received_at: "2026-03-10T12:00:00Z"
  };
  assert.strictEqual(classifyReceiptOutcome({ ...baseRec, accepted: 5 }), "ACCEPTED");
  assert.strictEqual(classifyReceiptOutcome({ ...baseRec, duplicate: 3 }), "DUPLICATE_REPLAY");
  assert.strictEqual(classifyReceiptOutcome({ ...baseRec, accepted: 2, rejected: 1 }), "PARTIAL_REJECTED");
  assert.strictEqual(classifyReceiptOutcome({ ...baseRec, conflicted: 1 }), "CONFLICTED");
  assert.strictEqual(classifyReceiptOutcome(baseRec), "NO_NEW_DATA");

  const histHtml = renderToStaticMarkup(
    React.createElement(IngestionHistoryPanel, {
      receipts: [{ ...baseRec, duplicate: 2 }],
      connections: [staleConn],
      loading: false
    })
  );
  assert.ok(histHtml.includes("Outage vs. No New Data"));
  assert.ok(histHtml.includes("IDEMPOTENT REPLAY"));
  assert.ok(histHtml.includes("Source Outage / Delay Active"));

  // 6. WorkLedgerPanel provenance & downstream stale correction badges (Screen 14)
  const fact: WorkFact = {
    id: "wf-1",
    tenant_id: "t-1",
    connection_id: "conn-1",
    source_record_id: "rec-99",
    revision: 2,
    subject_pseudonym: "hmac_abcdef1234567890",
    start_at: "2026-03-10T09:00:00Z",
    end_at: "2026-03-10T17:00:00Z",
    work_tz: "Europe/London",
    kind: "WORK",
    payload_hash: "h-1",
    receipt_id: "rcpt-abcdef1234",
    recorded_at: "2026-03-10T17:05:00Z"
  };
  const corr: LateCorrectionRecord = {
    id: "cor-1",
    tenantId: "t-1",
    connectionId: "conn-1",
    sourceRecordId: "rec-99",
    revision: 2,
    affectedStart: "2026-03-01T00:00:00Z",
    affectedEnd: "2026-03-10T00:00:00Z",
    impactedReleases: ["rel-1"],
    impactedPackages: ["pkg-1"],
    status: "STALE_MARKED",
    recordedAt: "2026-03-10T17:06:00Z",
    acknowledgedBy: null,
    acknowledgedAt: null,
    reviewerNotes: null
  };
  const ledgerHtml = renderToStaticMarkup(
    React.createElement(WorkLedgerPanel, {
      workFacts: [fact],
      corrections: [corr],
      connections: [freshConn],
      loading: false
    })
  );
  assert.ok(ledgerHtml.includes("rec-99"));
  assert.ok(ledgerHtml.includes("r2"));
  assert.ok(ledgerHtml.includes("STALE DOWNSTREAM"));
  assert.ok(ledgerHtml.includes("STALE_MARKED"));
  assert.ok(ledgerHtml.includes("Append-Only Correction History"));

  console.log("✔ Stage 4 workspace unit tests PASSED (6 suites).");
}

run();
