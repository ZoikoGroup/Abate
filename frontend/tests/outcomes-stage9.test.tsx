// frontend/tests/outcomes-stage9.test.tsx
// Unit tests for Stage 9 Outcomes (Plane B) and AI-Change Assessment (Screens 26–27).
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OutcomesAiChangeTab } from "../src/components/Tabs/OutcomesAiChangeTab";
import { OutcomesPlaneBPanel } from "../src/components/Tabs/outcomes/OutcomesPlaneBPanel";
import { AiChangeAssessmentPanel } from "../src/components/Tabs/outcomes/AiChangeAssessmentPanel";
import { OutcomesAdversarialLabPanel } from "../src/components/Tabs/outcomes/OutcomesAdversarialLabPanel";
import { PRESET_TENANTS, type AiWorkDesignAssessmentView, type OutcomeDefinitionView, type OutcomeEvaluationView } from "../src/api/client";

(globalThis as unknown as { React: typeof React }).React = React;

function run() {
  // 1. OutcomesAiChangeTab in OIDC production mode hides sandbox lab and defaults flags OFF
  const prodHtml = renderToStaticMarkup(
    React.createElement(OutcomesAiChangeTab, {
      currentTenant: PRESET_TENANTS[0],
      token: null,
      tenantName: "Northwind Legal",
      devTokenEnabled: false
    })
  );
  assert.ok(prodHtml.includes("Work-Design Outcomes &amp; Governed AI Change"), "Missing PageHeader title");
  assert.ok(prodHtml.includes("Northwind Legal"), "Missing tenantName badge");
  assert.ok(prodHtml.includes("Plane B Feature Flag Disabled"), "Plane B must default disabled");
  assert.ok(prodHtml.includes("These results do not change the status of any risk above."), "Missing Plane B standing rule");
  assert.ok(!prodHtml.includes("1. Prohibited Claim Injection"), "Adversarial sandbox lab must stay hidden when devTokenEnabled is false");

  // 2. OutcomesPlaneBPanel renders evaluations & PermittedClaims when flag enabled
  const sampleDef: OutcomeDefinitionView = {
    id: "def-1",
    tenantId: "t-1",
    isPrototype: false,
    outcomeId: "WORKLOAD_SUSTAINABILITY",
    version: 1,
    outcomeClass: "PERFORMANCE_OUTCOME",
    family: "WORKLOAD_SUSTAINABILITY",
    purpose: "Cohort sustainable hours index",
    prohibitedInterpretation: "Must not claim individual resilience or hazard mitigation",
    unit: "ratio",
    definition: {},
    qualityRules: {},
    privacyClass: "CLASS_B",
    status: "APPROVED",
    definitionHash: "hash-def-1"
  };
  const sampleEval: OutcomeEvaluationView = {
    id: "eval-1",
    tenantId: "t-1",
    outcomeId: "WORKLOAD_SUSTAINABILITY",
    outcomeVersion: 1,
    releaseId: "rel-12345678-aaaa-4bbb-8ccc-000000000001",
    plane: "B",
    comparisonBasis: { method: "PRE_POST_INTERVENTION" },
    confounders: {},
    seriesBreak: true,
    outcomeConfidence: "MEDIUM",
    permittedClaims: ["Observed 15% improvement in uninterrupted focus blocks."],
    evidenceRefs: [],
    createdAt: "2026-04-01T10:00:00.000Z"
  };
  const planeBHtml = renderToStaticMarkup(
    React.createElement(OutcomesPlaneBPanel, {
      planeBEnabled: true,
      loadingFlags: false,
      loading: false,
      outcomeDefs: [sampleDef],
      evaluations: [sampleEval],
      selectedOutcomeId: "WORKLOAD_SUSTAINABILITY",
      onChangeSelectedOutcomeId: () => {},
      evalReleaseId: sampleEval.releaseId,
      onChangeEvalReleaseId: () => {},
      claimText: "Test claim",
      onChangeClaimText: () => {},
      evalConfidence: "MEDIUM",
      onChangeEvalConfidence: () => {},
      evalSeriesBreak: false,
      onChangeEvalSeriesBreak: () => {},
      displayTimezone: "Europe/London",
      onTogglePlaneBFlag: () => {},
      onEvaluateOutcome: () => {}
    })
  );
  assert.ok(planeBHtml.includes("Record Evaluation (Plane B)"), "Missing submit button");
  assert.ok(planeBHtml.includes("SERIES BREAK"), "Missing series break badge");
  assert.ok(planeBHtml.includes("Observed 15% improvement"), "Missing permitted claim rendering");

  // 3. AiChangeAssessmentPanel renders 8-stage accessible stepper and Two-Plane Co-Display Guard
  const sampleAssessment: AiWorkDesignAssessmentView = {
    id: "assm-1",
    tenantId: "t-1",
    profileId: "prof-1",
    profileVersion: 1,
    stage: "REGISTERED",
    baselineReleaseIds: [],
    hazardIds: ["haz-1"],
    controlIds: [],
    verificationRefs: [],
    version: 1,
    profile: {
      id: "prof-1",
      tenantId: "t-1",
      title: "Drafting Assistant",
      version: 1,
      affectedRoles: ["Analyst"],
      affectedTasks: ["Drafting"],
      automationMode: "ASSIST",
      decisionRights: "Human reviewer retains approval authority",
      humanOverride: "Any reviewer can override",
      monitoringChanges: "Weekly cadence audit",
      throughputAssumptions: "Baseline neutral",
      rolloutDate: "2026-04-01",
      trainingSupport: "Reviewer onboarding"
    }
  };
  const aiChangeHtml = renderToStaticMarkup(
    React.createElement(AiChangeAssessmentPanel, {
      aiChangeEnabled: true,
      assessments: [sampleAssessment],
      activeAssessmentId: "assm-1",
      onSelectAssessmentId: () => {},
      evaluationsCount: 1,
      loading: false,
      suggestedHazardRun: null,
      profileTitle: "",
      onChangeProfileTitle: () => {},
      affectedRoles: "",
      onChangeAffectedRoles: () => {},
      affectedTasks: "",
      onChangeAffectedTasks: () => {},
      automationMode: "ASSIST",
      onChangeAutomationMode: () => {},
      decisionRights: "",
      onChangeDecisionRights: () => {},
      onAdvanceStage: () => {},
      onSuggestHazards: () => {},
      onCreateAiChange: () => {}
    })
  );
  assert.ok(aiChangeHtml.includes('aria-label="AI work-design assessment stages"'), "Missing accessible 8-stage stepper");
  assert.ok(aiChangeHtml.includes('aria-current="step"'), "Current stage must set aria-current=step");
  assert.ok(aiChangeHtml.includes("Two-Plane Co-Display Guard"), "Open Plane A obligations + Plane B evals must display Co-Display Guard");
  assert.ok(aiChangeHtml.includes("Advance to BASELINE"), "REGISTERED stage must expose Advance to BASELINE");

  // 4. OutcomesAdversarialLabPanel renders both sandbox safeguard checks
  const labHtml = renderToStaticMarkup(
    React.createElement(OutcomesAdversarialLabPanel, {
      loading: false,
      hasToken: true,
      planeBEnabled: true,
      onTestProhibitedClaim: () => {},
      onTestPrematureClosure: () => {}
    })
  );
  assert.ok(labHtml.includes("1. Prohibited Claim Injection"));
  assert.ok(labHtml.includes("2. Premature AI Closure Attack"));

  // 5. Source hygiene: zero hardcoded 00000000-0000-4000-* fixture UUIDs in Stage 9 components
  const here = path.dirname(fileURLToPath(import.meta.url));
  const stage9Files = [
    path.resolve(here, "../src/components/Tabs/OutcomesAiChangeTab.tsx"),
    path.resolve(here, "../src/components/Tabs/outcomes/OutcomesPlaneBPanel.tsx"),
    path.resolve(here, "../src/components/Tabs/outcomes/AiChangeAssessmentPanel.tsx"),
    path.resolve(here, "../src/components/Tabs/outcomes/OutcomesAdversarialLabPanel.tsx")
  ];
  for (const file of stage9Files) {
    const src = fs.readFileSync(file, "utf8");
    assert.ok(!src.includes("00000000-0000-4000-"), `Hardcoded fixture UUID found in ${path.basename(file)}`);
  }

  console.log("✔ Stage 9 Outcomes & AI Change unit tests PASSED (5 suites).");
}

run();
