// frontend/tests/ai-stage8.test.tsx
// Unit tests for Stage 8 Bounded AI & Safe Actions screens (Screen 25).
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BoundedAiTab } from "../src/components/Tabs/BoundedAiTab";
import { AiAdversarialLabPanel } from "../src/components/Tabs/ai/AiAdversarialLabPanel";
import { AiKillSwitchesPanel } from "../src/components/Tabs/ai/AiKillSwitchesPanel";
import { AiQuotaAndAuditPanel } from "../src/components/Tabs/ai/AiQuotaAndAuditPanel";
import { PRESET_TENANTS, type ActionAttemptView, type AiQuotaStatus, type AiRunView } from "../src/api/client";

(globalThis as unknown as { React: typeof React }).React = React;

function run() {
  // 1. BoundedAiTab in OIDC production mode hides sandbox adversarial lab and renders Simulation badge
  const prodHtml = renderToStaticMarkup(
    React.createElement(BoundedAiTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      tenantName: "Northwind Legal",
      devTokenEnabled: false,
      actionProviderMode: "simulation"
    })
  );
  assert.ok(prodHtml.includes("Bounded AI &amp; Safe Action Execution"), "Missing PageHeader title");
  assert.ok(prodHtml.includes("AI-INDEPENDENT CORE"), "Missing AI-independent badge");
  assert.ok(prodHtml.includes("Northwind Legal"), "Missing tenantName display");
  assert.ok(prodHtml.includes("External Actions: Simulation (off by default)"), "Missing Simulation badge");
  assert.ok(!prodHtml.includes("1. Test Prompt Injection"), "Adversarial sandbox lab must stay hidden when devTokenEnabled is false");
  assert.ok(prodHtml.includes("canToggle: false"), "Kill switches must be read-only in OIDC tenant sessions");

  // 2. BoundedAiTab in live action provider mode displays Live (allow-listed) indicator
  const liveHtml = renderToStaticMarkup(
    React.createElement(BoundedAiTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      devTokenEnabled: true,
      actionProviderMode: "live"
    })
  );
  assert.ok(liveHtml.includes("External Actions: Live (allow-listed)"), "Missing Live (allow-listed) badge");
  assert.ok(liveHtml.includes("1. Test Prompt Injection"), "Sandbox lab should render when devTokenEnabled is true");

  // 3. AiAdversarialLabPanel renders all 6 verification checks
  const labHtml = renderToStaticMarkup(
    React.createElement(AiAdversarialLabPanel, {
      loading: false,
      hasToken: true,
      onRunLabTest: () => {}
    })
  );
  assert.ok(labHtml.includes("1. Test Prompt Injection"));
  assert.ok(labHtml.includes("2. Test Citation Fabrication"));
  assert.ok(labHtml.includes("3. Test Numeric Tampering"));
  assert.ok(labHtml.includes("4. Test Individual Inference"));
  assert.ok(labHtml.includes("5. Test Parameter Mutation"));
  assert.ok(labHtml.includes("6. Test Timeout Reconciliation"));

  // 4. AiKillSwitchesPanel renders ACTIVE (DISABLED) badge and Re-enable button for tripped switches
  const ksHtml = renderToStaticMarkup(
    React.createElement(AiKillSwitchesPanel, {
      killSwitches: [{ scope: "all_ai", active: true, changed_by: "ops-1", changed_at: "2026-04-01T00:00:00Z", reason: "Drill" }],
      actionProviderMode: "simulation",
      devTokenEnabled: true,
      loading: false,
      onToggleKillSwitch: () => {}
    })
  );
  assert.ok(ksHtml.includes("ACTIVE (DISABLED)"), "Active kill switch must render ACTIVE (DISABLED)");
  assert.ok(ksHtml.includes("Re-enable Service"), "Active kill switch must offer Re-enable Service in dev mode");
  assert.ok(ksHtml.includes("INACTIVE (ONLINE)"), "Untripped switches must render INACTIVE (ONLINE)");

  // 5. AiQuotaAndAuditPanel renders quota table, PROPOSED accept/discard actions, and UNKNOWN_OUTCOME reconciliation
  const sampleQuota: AiQuotaStatus = {
    tenantId: "t-1",
    window: "CALENDAR_MONTH_UTC",
    windowStart: "2026-04-01T00:00:00.000Z",
    resetAt: "2026-05-01T00:00:00.000Z",
    allAiDisabled: false,
    useCases: [
      {
        useCaseKey: "explain_release",
        version: 1,
        modelRef: "bounded-mock-v1",
        enabled: true,
        monthlyBudgetMinor: 10000,
        spentMinor: 250,
        remainingMinor: 9750,
        estimatedRunCostMinor: 50,
        remainingRunsEst: 195,
        windowStart: "2026-04-01T00:00:00.000Z",
        resetAt: "2026-05-01T00:00:00.000Z",
        killSwitchActive: false
      }
    ]
  };
  const sampleRun: AiRunView = {
    id: "run-12345678-aaaa-4bbb-8ccc-000000000001",
    tenantId: "t-1",
    useCaseKey: "explain_release",
    useCaseVersion: 1,
    actorId: "actor-1",
    contextRefs: [{ type: "RELEASE", id: "rel-1" }],
    status: "PROPOSED",
    modelRef: "bounded-mock-v1",
    promptVersion: "v1",
    tokensIn: 120,
    tokensOut: 85,
    createdAt: "2026-04-01T10:00:00.000Z"
  };
  const sampleAttempt: ActionAttemptView = {
    id: "att-12345678-aaaa-4bbb-8ccc-000000000002",
    tenantId: "t-1",
    tool: "ticket_notification",
    target: "team-delivery",
    paramHash: "sha256-test",
    resourceVersion: 1,
    effectKey: "eff-1",
    state: "UNKNOWN_OUTCOME",
    fencingToken: 7,
    createdAt: "2026-04-01T10:05:00.000Z"
  };
  const auditHtml = renderToStaticMarkup(
    React.createElement(AiQuotaAndAuditPanel, {
      quota: sampleQuota,
      runs: [sampleRun],
      actionHistory: [sampleAttempt],
      loading: false,
      displayTimezone: "Europe/London",
      onAcceptProposal: () => {},
      onDiscardProposal: () => {},
      onReconcileAction: () => {}
    })
  );
  assert.ok(auditHtml.includes("explain_release"), "Quota table must list use case");
  assert.ok(auditHtml.includes("OPERATIONAL"), "Quota status badge missing");
  assert.ok(auditHtml.includes("Accept") && auditHtml.includes("Discard"), "PROPOSED runs must expose Accept/Discard");
  assert.ok(auditHtml.includes("Reconcile Provider Receipt"), "UNKNOWN_OUTCOME must expose Reconcile Provider Receipt");
  assert.ok(auditHtml.includes("#7"), "Fencing token must display");

  console.log("✔ Stage 8 AI & Actions unit tests PASSED (5 suites).");
}

run();
