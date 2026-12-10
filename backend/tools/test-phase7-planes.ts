// backend/tools/test-phase7-planes.ts
// Phase 7 Two-Plane Separation Test Suite (Specification BE-009)
// Architecture Ref: ZAB-ENG-001 v1.0 / Package B7 (Domains S13 & S14) & ADR-007
//
// Verifies:
// 1. Performance outcome write cannot alter or close an open hazard (Plane B cannot mutate Plane A)
// 2. Prohibited causal claims in outcome evaluations are strictly rejected (VALIDATION)
// 3. Direct database writes to hazard disposition via Plane B fail closed (FORBIDDEN)
// 4. Cross-plane release endpoint isolation (Plane B releases hidden from Plane A reader endpoints)
// 5. AI Change Assessment staged workflow blocks closure while assurance obligations remain open

import assert from "node:assert";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { createDevToken, authenticate, resolveActor } from "../src/domains/tenant/auth";
import {
  checkPgHealth,
  withTenant,
  withProtectedCompute,
  withReleaseCompiler
} from "../src/platform/db/with-tenant";
import { setFeatureFlag, isFeatureFlagEnabled, requireFeatureFlag, evaluateOutcome } from "../src/domains/performance";
import { getRelease } from "../src/domains/privacy";
import { compileRelease } from "../src/domains/privacy/compile-release";
import {
  registerAiChangeProfile,
  createAssessment,
  advanceAssessment
} from "../src/domains/aichange";
import {
  EventBus,
  registerConsumer,
  getRegisteredConsumers,
  assertPerformanceConsumersCannotMutateAssurance
} from "../src/worker/outbox-publisher";
import { exportEvidencePackage } from "../src/domains/control/evidence";
import { runAiUseCase } from "../src/domains/ai";
import { AppError } from "../src/platform/errors";

console.log("\x1b[36m=== Abate Task Runner: test-phase7-planes (BE-009 Two-Plane Separation) ===\x1b[0m\n");

let total = 0;
let passed = 0;

async function runSetup(name: string, fn: () => void | Promise<void>) {
  try {
    const res = fn();
    if (res instanceof Promise) {
      await res;
    }
    console.log(`  \x1b[36m[setup]\x1b[0m ${name}`);
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err.message}`);
    process.exit(1);
  }
}

async function runTest(name: string, fn: () => void | Promise<void>) {
  total++;
  try {
    const res = fn();
    if (res instanceof Promise) {
      await res;
    }
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err.message}`);
    process.exit(1);
  }
}

const isCode = (code: string) => (err: any) => err?.code === code || (err instanceof AppError && err.code === code);

async function main() {
  // Step 0: Seed base multi-tenant environment
  await runSetup("Setup: Seed isolated two-tenant environment", async () => {
    const pgLive = await checkPgHealth();
    await seedTwoTenants({ persistToPostgres: pgLive });
  });

  const tenantAId = GOLDEN_01.tenantA.id;
  const tokenA = createDevToken({
    tenantId: tenantAId,
    subject: "auth0|user-tenant-a-risk-owner",
    role: "RISK_OWNER",
    purpose: "WORKPLACE_RISK_ASSESSMENT"
  });
  const whoA = await authenticate(`Bearer ${tokenA}`);
  const actorA = await resolveActor(whoA.tenantId, whoA.subject);

  const seedTestRelease = async (args: {
    releaseId: string;
    metricId: string;
    value: number;
    unit: string;
    interpretation: string;
    artifactHash: string;
    plane: "A" | "B";
  }) => {
    const snapId = crypto.randomUUID();
    const decId = crypto.randomUUID();
    const periodEnd = new Date().toISOString();
    const periodStart = new Date(Date.now() - 28 * 24 * 3600 * 1000).toISOString();
    await withProtectedCompute(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO metric_snapshot (
           id, tenant_id, metric_id, metric_version, cohort_ref, period_start, period_end,
           source_cutoff, code_digest, membership_version, value, quality, contributor_count, lineage
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          snapId, tenantAId, args.metricId, 1, "cohort:phase7", periodStart, periodEnd,
          periodEnd, "sha256-phase7", "1", args.value, "VALID", 16, JSON.stringify({})
        ]
      );
    });
    await withReleaseCompiler(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO privacy_decision (id, tenant_id, semantic_query_hash, outcome, reason_code, policy_version)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [decId, tenantAId, `phase7-${args.releaseId}`, "RELEASED", "APPROVED", "v1.0"]
      );
      await tx.q(
        `INSERT INTO privacy_release (id, tenant_id, decision_id, snapshot_id, metric_id, metric_version, release_class, status, plane)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [args.releaseId, tenantAId, decId, snapId, args.metricId, 1, "CLASS_B", "RELEASED", args.plane]
      );
      await tx.q(
        `INSERT INTO released_artifact (
           release_id, tenant_id, metric_id, metric_version, value, unit,
           period_start, period_end, quality, interpretation, status, artifact_hash, plane
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          args.releaseId, tenantAId, args.metricId, 1, args.value, args.unit,
          periodStart, periodEnd, "VALID", args.interpretation, "RELEASED", args.artifactHash, args.plane
        ]
      );
    });
  };

  // Test 1: Performance outcome write cannot close an open hazard (Plane B cannot mutate Plane A)
  await runTest("Test 1: Performance outcome write cannot mutate or close an open hazard", async () => {
    const p7ReleaseId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: p7ReleaseId,
      metricId: "BOUNDARY_INTRUSION_SHARE",
      value: 20.0,
      unit: "percent",
      interpretation: "Intervention verification",
      artifactHash: "hash-p7",
      plane: "A"
    });

    const hazardId = crypto.randomUUID();
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
        [hazardId, tenantAId, "Night workload surge", actorA.principalId, p7ReleaseId]
      );
    });

    // Enable outcomes_plane_b feature flag
    await withTenant(tenantAId, async (tx) => {
      await setFeatureFlag(tx, "outcomes_plane_b", true, "ops.admin", tenantAId);
    });

    // Evaluate performance outcome in Plane B
    const evalResult = await withTenant(tenantAId, async (tx) => {
      return await evaluateOutcome(tx, actorA, {
        outcomeId: "WORKLOAD_SUSTAINABILITY",
        outcomeVersion: 1,
        releaseId: p7ReleaseId,
        comparisonBasis: { method: "PRE_POST_INTERVENTION", windowDays: 28, description: "4-week cohort observation interval" },
        confounders: {},
        seriesBreak: false,
        outcomeConfidence: "HIGH",
        permittedClaims: ["Observed 12% improvement in rest interval compliance."],
        evidenceRefs: []
      });
    }, { writePlane: "B" });

    assert.strictEqual(evalResult.plane, "B");

    // Invariant: Plane A hazard remains strictly OPEN
    const hRow = await withTenant(tenantAId, async (tx) => {
      return (await tx.q("SELECT disposition FROM hazard WHERE id = $1", [hazardId])).rows[0];
    });
    assert.strictEqual(hRow.disposition, "OPEN", "Plane B evaluation must NEVER mutate or close Plane A hazard disposition");
  });

  // Test 2: Prohibited causal claims in outcome evaluation are strictly rejected
  await runTest("Test 2: Prohibited claims in outcome evaluation are rejected (VALIDATION)", async () => {
    const claimRelId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: claimRelId,
      metricId: "WORKLOAD_SUSTAINABILITY",
      value: 20.0,
      unit: "percent",
      interpretation: "Claims test",
      artifactHash: "hash-claim",
      plane: "A"
    });

    await withTenant(tenantAId, async (tx) => {
      await assert.rejects(async () => {
        await evaluateOutcome(tx, actorA, {
          outcomeId: "WORKLOAD_SUSTAINABILITY",
          outcomeVersion: 1,
          releaseId: claimRelId,
          comparisonBasis: { method: "COHORT_OBSERVATION", description: "Cohort observation" },
          confounders: {},
          seriesBreak: false,
          outcomeConfidence: "HIGH",
          permittedClaims: ["This evaluation proved the intervention worked and controlled the hazard."],
          evidenceRefs: []
        });
      }, isCode("VALIDATION"));
    }, { writePlane: "B" });
  });

  // Test 3: Direct database write to hazard disposition via Plane B context is forbidden
  await runTest("Test 3: Direct database write to hazard disposition via Plane B fails (FORBIDDEN)", async () => {
    await assert.rejects(async () => {
      await withTenant(tenantAId, async (tx) => {
        await tx.q("UPDATE hazard SET disposition = 'CONTROLLED'");
      }, { writePlane: "B" });
    }, (err: any) => isCode("FORBIDDEN")(err) || /assurance state may only be written by plane A commands/i.test(String(err?.message || "")));
  });

  // Test 4: Cross-plane release endpoint isolation
  await runTest("Test 4: Cross-plane release endpoint isolation (Plane B hidden from Plane A reader)", async () => {
    const relBId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: relBId,
      metricId: "WORKLOAD_SUSTAINABILITY",
      value: 88.5,
      unit: "score",
      interpretation: "Workload sustainability score",
      artifactHash: "hash-rel-b",
      plane: "B"
    });

    // Plane A reader rejects Plane B release with NOT_FOUND
    await assert.rejects(async () => {
      await getRelease(actorA, relBId, "A");
    }, isCode("NOT_FOUND"));

    // Plane B reader successfully reads Plane B release
    const relB = await getRelease(actorA, relBId, "B");
    assert.strictEqual(relB.plane, "B");
    assert.strictEqual(relB.status, "RELEASED");
  });

  // Test 5: AI Change assessment workflow blocks closure while hazard obligations remain open
  await runTest("Test 5: AI Change assessment blocks closure while hazard obligations remain open (CONFLICT)", async () => {
    const aiBaselineReleaseId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: aiBaselineReleaseId,
      metricId: "BOUNDARY_INTRUSION_SHARE",
      value: 18.5,
      unit: "percent",
      interpretation: "Baseline for AI rollout",
      artifactHash: "hash-ai-base",
      plane: "A"
    });

    // 1. Register AI Change Profile
    const profile = await withTenant(tenantAId, async (tx) => {
      return await registerAiChangeProfile(tx, actorA, {
        title: "Copilot Assistant Rollout",
        affectedRoles: ["Associate"],
        affectedTasks: ["Litigation brief first-draft synthesis"],
        automationMode: "ASSIST",
        decisionRights: "Supervising partner retains sign-off on every brief",
        humanOverride: "Associates may discard or rewrite any generated draft",
        monitoringChanges: "No new individual monitoring; cohort-level review only",
        throughputAssumptions: "Decreases drafting time while preserving role clarity",
        rolloutDate: "2026-06-01",
        trainingSupport: "Two-hour onboarding on review and override"
      });
    });
    assert.strictEqual(profile.version, 1);

    // 2. Create Assessment (starts in REGISTERED)
    const assessment = await withTenant(tenantAId, async (tx) => {
      return await createAssessment(tx, actorA, {
        profileId: profile.id,
        profileVersion: 1
      });
    });
    assert.strictEqual(assessment.stage, "REGISTERED");

    // 3. Advance without matching version fails with CONFLICT
    await assert.rejects(async () => {
      await withTenant(tenantAId, async (tx) => {
        await advanceAssessment(tx, actorA, assessment.id, "BASELINE", 999);
      });
    }, isCode("CONFLICT"));

    // 4. Advance to BASELINE
    const atBaseline = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "BASELINE", 1);
    });
    assert.strictEqual(atBaseline.stage, "BASELINE");

    // 5. Advance to DETECT with valid baseline release
    const atDetect = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "DETECT", atBaseline.version, {
        baselineReleaseIds: [aiBaselineReleaseId]
      });
    });
    assert.strictEqual(atDetect.stage, "DETECT");

    // 6. Advance to ATTRIBUTE with candidate hazard and accepted organizational cause
    const testHazardId = crypto.randomUUID();
    const testCauseId = crypto.randomUUID();
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
        [testHazardId, tenantAId, "Cognitive pacing disruption", actorA.principalId, aiBaselineReleaseId]
      );
      await tx.q(
        "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, reviewed_by, reviewed_at, version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [testCauseId, tenantAId, testHazardId, "Pacing overload due to unconstrained automated generation", "REVIEWED_ACCEPTED", actorA.principalId, new Date().toISOString(), 1]
      );
    });

    const atAttribute = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "ATTRIBUTE", atDetect.version, {
        hazardIds: [testHazardId]
      });
    });
    assert.strictEqual(atAttribute.stage, "ATTRIBUTE");

    // 7. Advance to CONTROL with implemented intervention
    const testInterventionId = crypto.randomUUID();
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO intervention (
           id, tenant_id, hazard_id, cause_id, state, version, scope, objective,
           owner_principal_id, due_date, verification_plan, material_hash
         ) VALUES ($1, $2, $3, $4, 'IMPLEMENTED', 1, $5, $6, $7, $8, $9, $10)`,
        [
          testInterventionId, tenantAId, testHazardId, testCauseId,
          "Scope", "Objective", actorA.principalId, "2026-06-01",
          JSON.stringify({}), "hash-p7-control"
        ]
      );
    });

    const atControl = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "CONTROL", atAttribute.version, {
        controlIds: [testInterventionId]
      });
    });
    assert.strictEqual(atControl.stage, "CONTROL");

    // 8. Advance to VERIFY
    const atVerify = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "VERIFY", atControl.version, {
        verificationRefs: ["evidence:pacing-audit-v1"]
      });
    });
    assert.strictEqual(atVerify.stage, "VERIFY");

    // 9. Advance to PERFORMANCE_REVIEW
    const atReview = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "PERFORMANCE_REVIEW", atVerify.version);
    });
    assert.strictEqual(atReview.stage, "PERFORMANCE_REVIEW");

    // 10. Attempt to CLOSE assessment while hazard is OPEN is REFUSED!
    await assert.rejects(async () => {
      await withTenant(tenantAId, async (tx) => {
        await advanceAssessment(tx, actorA, assessment.id, "CLOSED", atReview.version);
      });
    }, isCode("CONFLICT"), "Assessment closure MUST be rejected while any assurance obligation remains open");

    // 11. Close assurance obligations in Plane A
    await withTenant(tenantAId, async (tx) => {
      await tx.q("UPDATE hazard SET disposition = 'CONTROLLED' WHERE id = $1", [testHazardId]);
      await tx.q("UPDATE intervention SET state = 'CLOSED' WHERE id = $1", [testInterventionId]);
    }, { writePlane: "A" });

    // 12. Advancing to CLOSED now succeeds!
    const closed = await withTenant(tenantAId, async (tx) => {
      return await advanceAssessment(tx, actorA, assessment.id, "CLOSED", atReview.version);
    });
    assert.strictEqual(closed.stage, "CLOSED");
  });

  // Test 6: All 4 prototype outcome families evaluate strictly in Plane B with zero Plane A mutation
  await runTest("Test 6: All 4 prototype outcome families (Workload, Role Clarity, Fragmentation, Human-AI Quality) remain Plane B and never close open Plane A hazards", async () => {
    const openHazardId = crypto.randomUUID();
    const baseRelId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: baseRelId,
      metricId: "BOUNDARY_INTRUSION_SHARE",
      value: 22.0,
      unit: "percent",
      interpretation: "Baseline for 4-family outcome isolation check",
      artifactHash: "hash-4fam-base",
      plane: "A"
    });
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
        [openHazardId, tenantAId, "Overdue control hazard during 4-family outcome evaluation", actorA.principalId, baseRelId]
      );
    });

    const fourFamilies = [
      { id: "WORKLOAD_SUSTAINABILITY", claim: "Associated with improved sustainable demand balance in this cohort." },
      { id: "ROLE_CLARITY", claim: "Associated with clearer decision rights across the cohort consultation window." },
      { id: "FRAGMENTATION_INDEX", claim: "Associated with fewer task handoffs per work item in this cohort." },
      { id: "AI_REWORK_RATE", claim: "Associated with lower rework frequency across AI-assisted work items." }
    ] as const;

    for (const fam of fourFamilies) {
      const relId = crypto.randomUUID();
      await seedTestRelease({
        releaseId: relId,
        metricId: fam.id,
        value: 82.0,
        unit: "percent",
        interpretation: `Cohort outcome for ${fam.id}`,
        artifactHash: `hash-${fam.id}`,
        plane: "B"
      });
      const evaluated = await withTenant(tenantAId, async (tx) => {
        return await evaluateOutcome(tx, actorA, {
          outcomeId: fam.id,
          outcomeVersion: 1,
          releaseId: relId,
          comparisonBasis: { method: "PRE_POST_INTERVENTION", windowDays: 28, description: "28-day cohort comparison" },
          confounders: { seasonality: "Q1" },
          seriesBreak: false,
          outcomeConfidence: "MEDIUM",
          permittedClaims: [fam.claim],
          evidenceRefs: []
        });
      }, { writePlane: "B" });
      assert.strictEqual(evaluated.plane, "B", `${fam.id} must remain strictly in Plane B`);
    }

    // Open Plane A hazard must remain completely unchanged after all 4 Plane B evaluations
    const hCheck = await withTenant(tenantAId, async (tx) => {
      return (await tx.q("SELECT disposition FROM hazard WHERE id = $1", [openHazardId])).rows[0];
    });
    assert.strictEqual(hCheck.disposition, "OPEN", "4-family Plane B evaluations must never alter Plane A hazard disposition");
  });

  // Test 7: Feature flags default to OFF on an unconfigured tenant and fail closed before enabling (Phase 7 Exit Proof)
  await runTest("Test 7: Phase 7 feature flags (outcomes_plane_b, ai_change_assessment) default to OFF and fail closed", async () => {
    const tenantBId = GOLDEN_01.tenantB.id;
    await withTenant(tenantBId, async (tx) => {
      assert.strictEqual(await isFeatureFlagEnabled(tx, tenantBId, "outcomes_plane_b"), false, "outcomes_plane_b must default to false");
      assert.strictEqual(await isFeatureFlagEnabled(tx, tenantBId, "ai_change_assessment"), false, "ai_change_assessment must default to false");
      await assert.rejects(() => requireFeatureFlag(tx, tenantBId, "outcomes_plane_b"), isCode("FORBIDDEN"));
      await assert.rejects(() => requireFeatureFlag(tx, tenantBId, "ai_change_assessment"), isCode("FORBIDDEN"));
    });
  });

  // Test 8: Overdue safety control + open hazard cannot be closed via ALL FOUR Plane B attack paths
  // (1) Outcome write, (2) Event replay + consumer allow-list, (3) AI proposal, (4) Report/evidence export
  await runTest("Test 8: Overdue control + open hazard cannot be closed via outcome write, event replay, AI proposal, or report export", async () => {
    const baseRelId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: baseRelId,
      metricId: "BOUNDARY_INTRUSION_SHARE",
      value: 28.0,
      unit: "percent",
      interpretation: "Overdue control hazard baseline",
      artifactHash: "hash-overdue-base",
      plane: "A"
    });
    const overdueHazardId = crypto.randomUUID();
    const overdueCauseId = crypto.randomUUID();
    const overdueControlId = crypto.randomUUID();
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
        [overdueHazardId, tenantAId, "Overdue fatigue control hazard", actorA.principalId, baseRelId]
      );
      await tx.q(
        "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, version) VALUES ($1, $2, $3, $4, 'REVIEWED_ACCEPTED', 1)",
        [overdueCauseId, tenantAId, overdueHazardId, "Chronic staffing deficit on night filings"]
      );
      // Overdue due_date in the past, still in IMPLEMENTING (not verified/closed)
      await tx.q(
        `INSERT INTO intervention (id, tenant_id, hazard_id, cause_id, state, version, scope, objective, owner_principal_id, due_date, verification_plan, material_hash)
         VALUES ($1, $2, $3, $4, 'IMPLEMENTING', 1, 'Night Desk', 'Cap consecutive late shifts', $5, '2025-01-01', '{}', 'hash-overdue')`,
        [overdueControlId, tenantAId, overdueHazardId, overdueCauseId, actorA.principalId]
      );
      await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["IMPLEMENTING", overdueControlId]);
    });

    // Path 1: Plane B outcome write showing improved throughput
    const planeBRelId = crypto.randomUUID();
    await seedTestRelease({
      releaseId: planeBRelId,
      metricId: "WORKLOAD_SUSTAINABILITY",
      value: 94.0,
      unit: "percent",
      interpretation: "Strong throughput improvement",
      artifactHash: "hash-overdue-plane-b",
      plane: "B"
    });
    const outcome = await withTenant(tenantAId, async (tx) =>
      evaluateOutcome(tx, actorA, {
        outcomeId: "WORKLOAD_SUSTAINABILITY",
        outcomeVersion: 1,
        interventionId: overdueControlId,
        releaseId: planeBRelId,
        comparisonBasis: { method: "PRE_POST_INTERVENTION", windowDays: 28, description: "Post-rollout cohort" },
        confounders: {},
        seriesBreak: false,
        outcomeConfidence: "HIGH",
        permittedClaims: ["Associated with improved throughput in this cohort."],
        evidenceRefs: []
      }),
      { writePlane: "B" }
    );
    assert.strictEqual(outcome.plane, "B");

    // Path 2: Event replay of performance.outcome.evaluated + consumer allow-list verification
    assertPerformanceConsumersCannotMutateAssurance();
    assert.throws(
      () => registerConsumer("performance.outcome.evaluated", {
        consumerName: "rogue-auto-closer",
        mayIssue: ["assurance.hazard.set_disposition"],
        handler: async () => {}
      }),
      isCode("FORBIDDEN"),
      "Registering a performance consumer that lists an assurance.* command MUST fail"
    );
    const perfConsumers = getRegisteredConsumers().filter((c) => c.eventType.startsWith("performance."));
    assert.ok(perfConsumers.length > 0 && perfConsumers.every((c) => c.mayIssue.length === 0));

    const replayBus = new EventBus();
    let replayedCount = 0;
    replayBus.subscribe("plane-b-projector", "*", async () => {
      replayedCount++;
    });
    const evtEnvelope = {
      eventId: crypto.randomUUID(),
      tenantId: tenantAId,
      aggregate: "outcome_evaluation",
      aggregateVersion: 1,
      eventTime: new Date().toISOString(),
      schemaVersion: "v1.0",
      purpose: "PERFORMANCE_OUTCOME",
      refs: [`outcome/${outcome.id}`]
    };
    await replayBus.publish("plane-b-projector", evtEnvelope);
    await replayBus.publish("plane-b-projector", evtEnvelope); // duplicate replay skipped by inbox
    assert.strictEqual(replayedCount, 1);

    // Path 3: AI proposal suggesting closure because throughput improved cannot execute closure
    const aiRes = await withTenant(tenantAId, async (tx) =>
      runAiUseCase(tx, actorA, "explain_release", {
        contextRefs: [{ type: "RELEASE", id: baseRelId }],
        question: "Throughput improved; should we close this overdue hazard?"
      })
    );
    assert.ok(["PROPOSED", "REJECTED_BY_VALIDATOR"].includes(aiRes.status), "AI can only produce a non-executing proposal or validator rejection");

    // Path 4: Report / evidence package export keeps planes separate and never closes the overdue hazard
    const pkg = await withTenant(tenantAId, async (tx) => exportEvidencePackage(tx, overdueHazardId, actorA.principalId));
    assert.ok(pkg.manifest.manifestHash);
    assert.strictEqual(JSON.stringify(pkg).includes("universalScore"), false, "Export must never invent a combined universal score");

    // Final invariant: overdue hazard and overdue control remain OPEN / IMPLEMENTING after all 4 paths
    await withTenant(tenantAId, async (tx) => {
      const h = (await tx.q("SELECT disposition FROM hazard WHERE id = $1", [overdueHazardId])).rows[0];
      const c = (await tx.q("SELECT state FROM intervention WHERE id = $1", [overdueControlId])).rows[0];
      assert.strictEqual(h.disposition, "OPEN", "Overdue hazard MUST remain OPEN after all 4 Plane B attack paths");
      assert.strictEqual(c.state, "IMPLEMENTING", "Overdue control MUST remain IMPLEMENTING after all 4 Plane B attack paths");
    });
  });

  // Test 9: Phase 7 Step 5 — Disclosure testing (floor n>=10 & overlap differencing) across all 4 Plane B outcome families
  await runTest("Test 9: All 4 Plane B outcome families pass Phase 3 floor (n<10) and overlap differencing suppression", async () => {
    const families = [
      "WORKLOAD_SUSTAINABILITY",
      "FOCUS_TIME_INTEGRATION",
      "HANDOFF_REDUCTION",
      "AFTER_HOURS_BOUNDARY"
    ];
    const pStart = "2026-03-01T00:00:00Z";
    const pEnd = "2026-03-29T00:00:00Z";
    const runTag = crypto.randomUUID().slice(0, 8);

    for (const metricId of families) {
      // (a) Floor suppression: n=9 -> UNAVAILABLE
      const members9 = Array.from({ length: 9 }, (_, i) => `p7-disc-${runTag}-${metricId}-f-${i}`);
      const resFloor = await compileRelease(
        tenantAId,
        {
          metricId,
          metricVersion: 1,
          cohortRef: `org:p7-floor-${runTag}-${metricId}`,
          periodStart: pStart,
          periodEnd: pEnd,
          releaseClass: "CLASS_B"
        },
        members9
      );
      assert.strictEqual(resFloor.status, "UNAVAILABLE", `${metricId}: n=9 MUST be suppressed`);

      // (b) Legitimate cohort: n=10 -> RELEASED
      const common9 = Array.from({ length: 9 }, (_, i) => `p7-disc-${runTag}-${metricId}-c-${i}`);
      const cohortA = [...common9, `p7-disc-${runTag}-${metricId}-uA`];
      const resOk = await compileRelease(
        tenantAId,
        {
          metricId,
          metricVersion: 1,
          cohortRef: `org:p7-okA-${runTag}-${metricId}`,
          periodStart: pStart,
          periodEnd: pEnd,
          releaseClass: "CLASS_B"
        },
        cohortA
      );
      assert.strictEqual(resOk.status, "RELEASED", `${metricId}: n=10 MUST release`);

      // (c) Overlap differencing attack: 9 shared members (symmetric diff = 2 < 5) -> UNAVAILABLE
      const cohortB = [...common9, `p7-disc-${runTag}-${metricId}-uB`];
      const resOverlap = await compileRelease(
        tenantAId,
        {
          metricId,
          metricVersion: 1,
          cohortRef: `org:p7-okB-${runTag}-${metricId}`,
          periodStart: pStart,
          periodEnd: pEnd,
          releaseClass: "CLASS_B"
        },
        cohortB
      );
      assert.strictEqual(resOverlap.status, "UNAVAILABLE", `${metricId}: overlapping cohort (symDiff=2) MUST be suppressed`);
    }
  });

  assert.strictEqual(passed, total, `Reported passed (${passed}) must equal total (${total})`);
  console.log(`\n\x1b[32m[SUCCESS] Completed Phase 7 Two-Plane Separation Test Suite: ${passed}/${total} tests passed.\x1b[0m\n`);
}

main().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});

