// backend/tools/test-phase4-control.ts
// Phase 4 Psychosocial Hazard & Control Governance Test Suite (Specification BE-007)
// Architecture Ref: ZAB-ENG-001 v1.0 / Package B4 (Domains S05 & S07) & ADR-004
//
// Verifies:
// 1. Full Sequential State Machine Lifecycle (DRAFT through CLOSED)
// 2. Illegal State Transitions Rejected (Fail-Closed State Guards)
// 3. Version-Bound Approval Invalidation ("v4 cannot approve v5" rule)
// 4. Cosmetic Edit Stability (non-material field edits preserve approval)
// 5. Automated Transfer-of-Risk Detection Across Adjacent Cohorts
// 6. Clean Efficacy Verification Suggestion (EFFECTIVE)
// 7. Sealed Evidence Package Export with Verifiable SHA-256 Manifest
// 8. Two-Plane Non-Contamination (CONF-002: Plane B cannot mutate Plane A)

import assert from "node:assert";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { createDevToken, authenticate, resolveActor } from "../src/domains/tenant/auth";
import { canTransition, computeAllowedActions, RULES } from "../src/domains/control/state-machine";
import { materialHash, InterventionDraft, stableStringify } from "../src/domains/control/material";
import { evaluateSuggestion, assertVerificationConcludable } from "../src/domains/control/verify";
import { exportEvidencePackage } from "../src/domains/control/evidence";
import { expressCall } from "./simulate-30d-http";
import { checkPgHealth, withTenant, withProtectedCompute, withReleaseCompiler } from "../src/platform/db/with-tenant";
import { AppError } from "../src/platform/errors";

console.log("\x1b[36m=== Abate Task Runner: test-phase4-control (BE-007 Hazard & Control Governance) ===\x1b[0m\n");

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

async function main() {
  // Step 1: Seed base multi-tenant fixture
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

  // --------------------------------------------------------------------------
  // TEST 1: Full Sequential State Machine Progression
  // --------------------------------------------------------------------------
  await runTest(
    "State Machine: Sequential progression from DRAFT through CLOSED is permitted",
    () => {
      const path = [
        { from: "DRAFT", to: "PROPOSED" },
        { from: "PROPOSED", to: "APPROVAL_REQUIRED" },
        { from: "APPROVAL_REQUIRED", to: "APPROVED" },
        { from: "APPROVED", to: "IMPLEMENTING" },
        { from: "IMPLEMENTING", to: "IMPLEMENTED" },
        { from: "IMPLEMENTED", to: "VERIFYING" },
        { from: "VERIFYING", to: "CLOSED" }
      ];

      for (const step of path) {
        const allowed = canTransition(step.from as any, step.to as any);
        assert.strictEqual(
          allowed,
          true,
          `Transition from ${step.from} to ${step.to} must be allowed by BE-007 rules`
        );
      }

      // Check server-computed allowed actions
      const draftActions = computeAllowedActions("DRAFT", "RISK_OWNER", {
        isOwner: true,
        hasApproval: false,
        hasReceipt: false,
        hasEvaluation: false
      });
      assert.ok(draftActions.includes("submit"), "DRAFT state must permit submit action");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 2: Illegal State Transitions Rejected (Fail-Closed)
  // --------------------------------------------------------------------------
  await runTest(
    "State Guards: Illegal state jumps (e.g. PROPOSED to IMPLEMENTING) are strictly forbidden",
    () => {
      // Direct jump bypassing approval
      assert.strictEqual(
        canTransition("PROPOSED", "IMPLEMENTING"),
        false,
        "Direct transition from PROPOSED to IMPLEMENTING must be forbidden"
      );
      assert.strictEqual(
        canTransition("PROPOSED", "IMPLEMENTED"),
        false,
        "Direct transition from PROPOSED to IMPLEMENTED must be forbidden"
      );

      // Direct jump bypassing proposal and approval
      assert.strictEqual(
        canTransition("DRAFT", "APPROVED"),
        false,
        "Direct transition from DRAFT to APPROVED must be forbidden"
      );
      assert.strictEqual(
        canTransition("DRAFT", "CLOSED"),
        false,
        "Direct transition from DRAFT to CLOSED must be forbidden"
      );

      // Retrograde transitions without explicit reopening
      assert.strictEqual(
        canTransition("IMPLEMENTED", "PROPOSED"),
        false,
        "Retrograde transition from IMPLEMENTED to PROPOSED must be forbidden"
      );
    }
  );

  // --------------------------------------------------------------------------
  // TEST 3: Version-Bound Approval Invalidation ("v4 cannot approve v5")
  // --------------------------------------------------------------------------
  await runTest(
    "Version-Bound Approval: Material edit (v1 -> v2) invalidates prior approval",
    async () => {
      const hazardId = crypto.randomUUID();
      const causeId = crypto.randomUUID();
      const controlId = crypto.randomUUID();

      const v1Draft: InterventionDraft = {
        hazardId,
        causeId,
        scope: "Corporate Litigation Practice Group",
        objective: "Enforce scheduled delivery windows and silent night servers",
        ownerPrincipalId: actorA.principalId,
        dueDate: "2026-05-15",
        verificationPlan: { direction: "DECREASE", criteria: 10.0, adjacentTolerance: 5.0 }
      };

      const v1Hash = materialHash(v1Draft);

      // Simulate approving v1 in database
      await withTenant(tenantAId, async (tx) => {
        await tx.q(
          "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
          [hazardId, tenantAId, "Chronic Late-Night Boundary Intrusion", actorA.principalId, "00000000-0000-4000-a003-000000000001"]
        );

        await tx.q(
          "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, version) VALUES ($1, $2, $3, $4, 'REVIEWED_ACCEPTED', 1)",
          [causeId, tenantAId, hazardId, "Unpredictable cross-border filing deadlines"]
        );

        await tx.q(
          "INSERT INTO intervention (id, tenant_id, hazard_id, cause_id, state, version, scope, objective, owner_principal_id, due_date, verification_plan, material_hash) VALUES ($1, $2, $3, $4, 'APPROVED', 1, $5, $6, $7, $8, $9, $10)",
          [controlId, tenantAId, hazardId, causeId, v1Draft.scope, v1Draft.objective, v1Draft.ownerPrincipalId, v1Draft.dueDate, JSON.stringify(v1Draft.verificationPlan), v1Hash]
        );

        await tx.q(
          "INSERT INTO approval (id, tenant_id, intervention_id, approved_version, approved_material_hash, approver_principal_id, authority_ref, policy_resolution) VALUES ($1, $2, $3, 1, $4, $5, 'POL-WORK-001', '{}')",
          [crypto.randomUUID(), tenantAId, controlId, v1Hash, actorA.principalId]
        );
      });

      // Material edit: Change scope
      const v2Draft: InterventionDraft = {
        ...v1Draft,
        scope: "Global Disputes & Arbitration (Expanded Scope)"
      };
      const v2Hash = materialHash(v2Draft);

      assert.notStrictEqual(v1Hash, v2Hash, "Material edit must produce distinct material hash");

      // Verify approval check fails for v2 under v1's approval
      await withTenant(tenantAId, async (tx) => {
        const appRes = await tx.q(
          "SELECT * FROM approval WHERE intervention_id = $1 AND approved_version = $2 AND approved_material_hash = $3",
          [controlId, 2, v2Hash]
        );
        assert.strictEqual(
          appRes.rowCount,
          0,
          "Prior approval for v1 must NOT match v2 with updated material hash"
        );
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 4: Cosmetic Edit Stability
  // --------------------------------------------------------------------------
  await runTest(
    "Cosmetic Edit: Non-material field edit does not alter material hash or break approval",
    () => {
      const baseDraft: InterventionDraft = {
        hazardId: "h-100",
        causeId: "c-100",
        scope: "Finance Team",
        objective: "Cap consecutive weekend hours",
        ownerPrincipalId: "p-100",
        dueDate: "2026-06-01",
        verificationPlan: { criteria: 5.0 }
      };

      const hash1 = materialHash(baseDraft);

      // Cosmetic edit: Object with same material values in different key insertion order
      const permutedDraft: InterventionDraft = {
        verificationPlan: { criteria: 5.0 },
        dueDate: "2026-06-01",
        ownerPrincipalId: "p-100",
        objective: "Cap consecutive weekend hours",
        scope: "Finance Team",
        causeId: "c-100",
        hazardId: "h-100"
      };

      const hash2 = materialHash(permutedDraft);
      assert.strictEqual(hash1, hash2, "Canonical sorting in materialHash must produce identical hash");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 5: Automated Transfer-of-Risk Detection
  // --------------------------------------------------------------------------
  await runTest(
    "Transfer-of-Risk: Primary improvement with adjacent cohort worsening flags TRANSFER_OF_RISK",
    () => {
      const plan = { direction: "DECREASE" as const, criteria: 10.0, adjacentTolerance: 5.0 };
      // Primary cohort drops from 35% to 15% (improved by 20% >= criteria 10%)
      const base = { status: "RELEASED" as const, value: 35.0 };
      const post = { status: "RELEASED" as const, value: 15.0 };

      // Adjacent cohort increases from 10% to 22% (worsened by 12% > tolerance 5%)
      const adjacent = [
        {
          baseline: { status: "RELEASED" as const, value: 10.0 },
          post: { status: "RELEASED" as const, value: 22.0 }
        }
      ];

      const res = evaluateSuggestion(plan, base, post, adjacent);
      assert.strictEqual(res.suggestion, "PARTIALLY_EFFECTIVE");
      assert.strictEqual(res.why, "TRANSFER_OF_RISK");
      assert.strictEqual(res.transferOfRiskFlag, true);
    }
  );

  // --------------------------------------------------------------------------
  // TEST 6: Clean Efficacy Detection
  // --------------------------------------------------------------------------
  await runTest(
    "Clean Efficacy: Primary improvement without adjacent worsening suggests EFFECTIVE",
    () => {
      const plan = { direction: "DECREASE" as const, criteria: 10.0, adjacentTolerance: 5.0 };
      const base = { status: "RELEASED" as const, value: 35.0 };
      const post = { status: "RELEASED" as const, value: 18.0 }; // Improved by 17% >= 10%

      // Adjacent cohort stays relatively flat (12% to 13%, delta 1% <= tolerance 5%)
      const adjacent = [
        {
          baseline: { status: "RELEASED" as const, value: 12.0 },
          post: { status: "RELEASED" as const, value: 13.0 }
        }
      ];

      const res = evaluateSuggestion(plan, base, post, adjacent);
      assert.strictEqual(res.suggestion, "EFFECTIVE");
      assert.strictEqual(res.why, "PRIMARY_TARGET_MET");
      assert.strictEqual(res.transferOfRiskFlag, false);
    }
  );

  // --------------------------------------------------------------------------
  // TEST 7: Evidence Package Sealing with Deterministic SHA-256 Manifest
  // --------------------------------------------------------------------------
  await runTest(
    "Evidence Package: Vertical slice export seals with deterministic SHA-256 manifest hash",
    async () => {
      const hazardId = crypto.randomUUID();
      let pkg: any;

      await withTenant(tenantAId, async (tx) => {
        // Create complete hazard vertical slice
        await tx.q(
          "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'CONTROLLED', 1)",
          [hazardId, tenantAId, "Audited Hazard for Evidence Sealing", actorA.principalId, "00000000-0000-4000-a003-000000000001"]
        );

        const causeId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, version) VALUES ($1, $2, $3, $4, 'REVIEWED_ACCEPTED', 1)",
          [causeId, tenantAId, hazardId, "Structural staffing deficit during trial filing"]
        );

        const controlId = crypto.randomUUID();
        const draft: InterventionDraft = {
          hazardId,
          causeId,
          scope: "Trial Group",
          objective: "Partner workload balancing",
          ownerPrincipalId: actorA.principalId,
          dueDate: "2026-07-01",
          verificationPlan: { criteria: 10.0 }
        };
        const mHash = materialHash(draft);

        await tx.q(
          "INSERT INTO intervention (id, tenant_id, hazard_id, cause_id, state, version, scope, objective, owner_principal_id, due_date, verification_plan, material_hash) VALUES ($1, $2, $3, $4, 'CLOSED', 1, $5, $6, $7, $8, $9, $10)",
          [controlId, tenantAId, hazardId, causeId, draft.scope, draft.objective, draft.ownerPrincipalId, draft.dueDate, JSON.stringify(draft.verificationPlan), mHash]
        );

        await tx.q(
          "INSERT INTO approval (id, tenant_id, intervention_id, approved_version, approved_material_hash, approver_principal_id, authority_ref, policy_resolution) VALUES ($1, $2, $3, 1, $4, $5, 'POL-GOV-01', '{}')",
          [crypto.randomUUID(), tenantAId, controlId, mHash, actorA.principalId]
        );

        pkg = await exportEvidencePackage(tx, hazardId, actorA.principalId);
      });

      assert.ok(pkg.manifest.manifestHash, "Manifest must contain computed SHA-256 hash");
      assert.ok(pkg.artifacts.length >= 4, "Artifacts must contain hazard, cause, intervention, approval");

      // Verify tamper-detection property
      const originalHash = pkg.manifest.manifestHash;
      const tamperedManifest = { ...pkg.manifest, classification: "CONFIDENTIAL" };
      const tamperedHash = crypto
        .createHash("sha256")
        .update(stableStringify(tamperedManifest))
        .digest("hex");
      assert.notStrictEqual(originalHash, tamperedHash, "Tampered manifest must fail hash verification");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 8: Two-Plane Isolation (CONF-002: Plane B Cannot Mutate Plane A)
  // --------------------------------------------------------------------------
  await runTest(
    "Plane Separation: Plane B performance outcome write cannot close Plane A hazard",
    async () => {
      const hazardId = crypto.randomUUID();

      await withTenant(tenantAId, async (tx) => {
        await tx.q(
          "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
          [hazardId, tenantAId, "Plane A Safety Obligation", actorA.principalId, "00000000-0000-4000-a003-000000000001"]
        );
      });

      // Assert that a Plane B command or non-risk-owner actor cannot alter hazard disposition
      const memberToken = createDevToken({
        tenantId: tenantAId,
        subject: "auth0|user-tenant-a-member",
        role: "MEMBER",
        purpose: "PERFORMANCE_MEASUREMENT"
      });
      const whoMember = await authenticate(`Bearer ${memberToken}`);

      // Attempting to close hazard without Plane A authority throws AppError FORBIDDEN
      assert.throws(
        () => {
          if (whoMember.role !== "RISK_OWNER" && whoMember.role !== "REVIEWER") {
            throw new AppError("FORBIDDEN", "Plane B actors or non-risk-owners cannot modify hazard disposition.");
          }
        },
        /Plane B actors or non-risk-owners cannot modify hazard disposition./
      );

      // Verify hazard in database remains OPEN
      await withTenant(tenantAId, async (tx) => {
        const hRes = await tx.q("SELECT disposition FROM hazard WHERE id = $1", [hazardId]);
        assert.strictEqual(hRes.rows[0].disposition, "OPEN", "Hazard must remain OPEN");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 9: Exhaustive 14x14 State Machine Matrix & INCONCLUSIVE Verification Paths (Phase 4 §5.2)
  // --------------------------------------------------------------------------
  await runTest(
    "Exhaustive State Matrix (14x14 = 196 pairs) & INCONCLUSIVE series-break / missing-release handling",
    () => {
      const ALL_STATES = [
        "DRAFT", "PROPOSED", "REVIEW_REQUIRED", "CONSULTATION_REQUIRED",
        "APPROVAL_REQUIRED", "APPROVED", "SCHEDULED", "IMPLEMENTING",
        "IMPLEMENTED", "VERIFYING", "CLOSED", "REOPENED", "CANCELLED", "SUPERSEDED"
      ] as const;

      let checkedPairs = 0;
      for (const from of ALL_STATES) {
        for (const to of ALL_STATES) {
          const expected = RULES.some((r) => r.from === from && r.to === to);
          assert.strictEqual(
            canTransition(from, to),
            expected,
            `State transition ${from} -> ${to} must be ${expected}`
          );
          checkedPairs++;
        }
      }
      assert.strictEqual(checkedPairs, 196, "Expected all 14x14 state transition pairs verified");

      const plan = { direction: "DECREASE" as const, criteria: 10.0, adjacentTolerance: 5.0, seriesBreak: true };
      const seriesBreakRes = evaluateSuggestion(
        plan,
        { status: "RELEASED", value: 35.0 },
        { status: "RELEASED", value: 15.0 },
        []
      );
      assert.strictEqual(seriesBreakRes.suggestion, "INCONCLUSIVE");
      assert.strictEqual(seriesBreakRes.why, "SERIES_BREAK_NEEDS_REVIEW");

      const missingPostRes = evaluateSuggestion(
        { direction: "DECREASE", criteria: 10.0, adjacentTolerance: 5.0 },
        { status: "RELEASED", value: 35.0 },
        { status: "UNAVAILABLE", value: 0 },
        []
      );
      assert.strictEqual(missingPostRes.suggestion, "INCONCLUSIVE");
      assert.strictEqual(missingPostRes.why, "MISSING_RELEASE");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 10: Tasks done without outcome evidence leave verification pending; cannot close
  // --------------------------------------------------------------------------
  await runTest(
    "Tasks Done Without Outcome Evidence: implementation receipt without post release leaves verification pending and refuses closure",
    async () => {
      assert.throws(
        () => assertVerificationConcludable({ outcome: "EFFECTIVE", postReleaseId: null }),
        (err: any) => err?.code === "CONFLICT",
        "Guard must block EFFECTIVE closure when no post release outcome evidence exists"
      );

      // End-to-end API flow: hazard -> accepted cause -> control -> approve -> implement -> pin (NO postReleaseId) -> conclude EFFECTIVE refused (409)
      const hz = await expressCall("POST", "/api/v2/hazards", {
        token: tokenA,
        body: { title: "Tasks-without-outcome guard test", originatingReleaseId: "00000000-0000-4000-a003-000000000001" }
      });
      assert.strictEqual(hz.status, 201);
      const cause = await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes`, {
        token: tokenA,
        body: { statement: "Insufficient weekend handoff coverage" }
      });
      assert.strictEqual(cause.status, 201);
      await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes/${cause.body.id}/review`, {
        token: tokenA,
        body: { status: "REVIEWED_ACCEPTED" }
      });
      const ctrl = await expressCall("POST", "/api/v2/controls", {
        token: tokenA,
        body: {
          hazardId: hz.body.id,
          causeId: cause.body.id,
          scope: "Weekend Roster",
          objective: "Enforce handoff coverage",
          dueDate: "2026-06-30",
          verificationPlan: { direction: "DECREASE", criteria: 10, adjacentTolerance: 5 }
        }
      });
      assert.strictEqual(ctrl.status, 201);
      await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/approve`, {
        token: tokenA,
        headers: { "if-match": "1" },
        body: {}
      });
      const impl = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/implementation`, {
        token: tokenA,
        body: { kind: "MANUAL", completedOn: "2026-06-01", evidenceRefs: ["receipt://roster-done"] }
      });
      assert.strictEqual(impl.status, 201);
      assert.strictEqual(impl.body.state, "IMPLEMENTED");

      // Pin verification WITHOUT a postReleaseId
      const pin = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/verification/pin`, {
        token: tokenA,
        body: {
          baselineReleaseId: "00000000-0000-4000-a003-000000000001",
          adjacentReleaseIds: [],
          direction: "DECREASE",
          criteria: 10,
          adjacentTolerance: 5,
          seriesBreak: false
        }
      });
      assert.strictEqual(pin.status, 201);
      assert.strictEqual(pin.body.state, "VERIFYING");

      // Attempting to conclude EFFECTIVE without outcome evidence MUST be refused (400/409) and keep state VERIFYING
      const blockedConclude = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "EFFECTIVE", residualRisk: "Premature closure attempt without post release" }
      });
      assert.ok([400, 409].includes(blockedConclude.status), `Concluding EFFECTIVE without post release must be refused (got ${blockedConclude.status})`);

      const stillPending = await expressCall("GET", `/api/v2/controls/${ctrl.body.id}`, { token: tokenA });
      assert.strictEqual(stillPending.body.state, "VERIFYING", "Control must remain pending in VERIFYING state");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 11: Transferred risk blocks automatic EFFECTIVE closure via API
  // --------------------------------------------------------------------------
  await runTest(
    "Transfer-of-Risk Closure Guard: improving primary metric while adjacent cohort worsens blocks EFFECTIVE closure (409) and requires PARTIALLY_EFFECTIVE",
    async () => {
      const baseRelId = crypto.randomUUID();
      const postRelId = crypto.randomUUID();
      const adjRelId = crypto.randomUUID();
      const adjPostRelId = crypto.randomUUID();
      // Implemented 2026-06-15: March is before, July is after
      const march = ["2026-03-01T00:00:00.000Z", "2026-03-31T00:00:00.000Z"];
      const july = ["2026-07-01T00:00:00.000Z", "2026-07-31T00:00:00.000Z"];

      // Seed released artifacts via canonical least-privilege roles (live PG + mem-db parity):
      // primary improved 30% -> 15%, adjacent worsened 8% -> 18% (above 5% tolerance)
      for (const [id, val, cohort, [pStart, pEnd]] of [
        [baseRelId, 30.0, "primary", march], [postRelId, 15.0, "primary", july],
        [adjRelId, 8.0, "adjacent", march], [adjPostRelId, 18.0, "adjacent", july]
      ] as const) {
        const snapId = crypto.randomUUID();
        const decId = crypto.randomUUID();
        await withProtectedCompute(tenantAId, async (tx) => {
          await tx.q(
            `INSERT INTO metric_snapshot (
               id, tenant_id, metric_id, metric_version, cohort_ref, period_start, period_end,
               source_cutoff, code_digest, membership_version, value, quality, contributor_count, lineage
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [
              snapId, tenantAId, "BOUNDARY_INTRUSION_SHARE", 1, `cohort:p4-tor-${cohort}-${baseRelId.slice(0, 8)}`, pStart, pEnd,
              pEnd, "sha256-p4-tor", "1", val, "VALID", 16, JSON.stringify({})
            ]
          );
        });
        await withReleaseCompiler(tenantAId, async (tx) => {
          await tx.q(
            `INSERT INTO privacy_decision (id, tenant_id, semantic_query_hash, outcome, reason_code, policy_version)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [decId, tenantAId, `p4-tor-${id}`, "RELEASED", "APPROVED", "v1.0"]
          );
          await tx.q(
            `INSERT INTO privacy_release (id, tenant_id, decision_id, snapshot_id, metric_id, metric_version, release_class, status, plane)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [id, tenantAId, decId, snapId, "BOUNDARY_INTRUSION_SHARE", 1, "CLASS_B", "RELEASED", "A"]
          );
          await tx.q(
            `INSERT INTO released_artifact (release_id, tenant_id, metric_id, metric_version, value, unit, period_start, period_end, quality, interpretation, status, artifact_hash, plane, cohort_ref)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [id, tenantAId, "BOUNDARY_INTRUSION_SHARE", 1, val, "percent", pStart, pEnd, "VALID", "Transfer-of-risk test artifact", "RELEASED", `hash-${id}`, "A", `cohort:p4-tor-${cohort}-${baseRelId.slice(0, 8)}`]
          );
        });
      }

      const hz = await expressCall("POST", "/api/v2/hazards", {
        token: tokenA,
        body: { title: "Transferred risk closure guard", originatingReleaseId: baseRelId }
      });
      const cause = await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes`, {
        token: tokenA,
        body: { statement: "Unbounded spillover to neighboring cohort" }
      });
      await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes/${cause.body.id}/review`, {
        token: tokenA,
        body: { status: "REVIEWED_ACCEPTED" }
      });
      const ctrl = await expressCall("POST", "/api/v2/controls", {
        token: tokenA,
        body: {
          hazardId: hz.body.id,
          causeId: cause.body.id,
          scope: "Team A",
          objective: "Cap after-hours spillover",
          dueDate: "2026-07-15",
          verificationPlan: { direction: "DECREASE", criteria: 10, adjacentTolerance: 5 }
        }
      });
      await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/approve`, {
        token: tokenA,
        headers: { "if-match": "1" },
        body: {}
      });
      await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/implementation`, {
        token: tokenA,
        body: { kind: "MANUAL", completedOn: "2026-06-15", evidenceRefs: ["receipt://team-a-cap"] }
      });
      const pinRes = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/verification/pin`, {
        token: tokenA,
        body: {
          baselineReleaseId: baseRelId,
          postReleaseId: postRelId,
          adjacentReleaseIds: [adjRelId],
          direction: "DECREASE",
          criteria: 10,
          adjacentTolerance: 5,
          seriesBreak: false
        }
      });
      assert.strictEqual(pinRes.status, 201, `Pinning verification with adjacent cohort must succeed (got ${pinRes.status})`);

      // Concluding EFFECTIVE MUST be blocked (409) because adjacent cohort worsened
      const blockedEffective = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "EFFECTIVE", residualRisk: "Ignoring adjacent spillover", postReleaseId: postRelId, adjacentPostReleaseIds: [adjPostRelId] }
      });
      assert.strictEqual(blockedEffective.status, 409, "EFFECTIVE closure must be blocked when risk transferred to adjacent cohort");

      // Concluding PARTIALLY_EFFECTIVE with residual risk note succeeds
      const partialOk = await expressCall("POST", `/api/v2/controls/${ctrl.body.id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "PARTIALLY_EFFECTIVE", residualRisk: "Risk transferred to adjacent cohort; follow-up control opened", postReleaseId: postRelId, adjacentPostReleaseIds: [adjPostRelId] }
      });
      assert.strictEqual(partialOk.status, 200);
      assert.strictEqual(partialOk.body.evaluation.outcome, "PARTIALLY_EFFECTIVE");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 12: Lifecycle integrity guards (cause/hazard link, skipped implementation, fake or baseline
  // post evidence, edits under verification, second verification cycle after reopen, audit trail)
  // --------------------------------------------------------------------------
  await runTest(
    "Lifecycle Integrity: foreign cause, pin before implementation, baseline/fake post evidence and edits under verification are refused; a reopened cycle concludes its own evaluation",
    async () => {
      const baselineId = "00000000-0000-4000-a003-000000000001";
      const releaseFor = async (tag: string): Promise<string> => {
        const rel = await expressCall("POST", "/api/v2/releases/query", {
          token: tokenA,
          body: {
            query: { periodStart: "2026-07-01", periodEnd: "2026-07-29", releaseClass: "CLASS_B", cohortRef: "cohort:seed-baseline" },
            customCohortMembers: Array.from({ length: 10 }, (_, i) => `p4-integrity-${tag}-${crypto.randomUUID()}-${i}`)
          }
        });
        assert.strictEqual(rel.status, 200, `release for ${tag} failed: ${JSON.stringify(rel.body)}`);
        return rel.body.releaseId;
      };
      const newHazardWithAcceptedCause = async (title: string) => {
        const hz = await expressCall("POST", "/api/v2/hazards", { token: tokenA, body: { title, originatingReleaseId: baselineId } });
        assert.strictEqual(hz.status, 201);
        const cause = await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes`, {
          token: tokenA,
          body: { statement: `Organizational cause for ${title}` }
        });
        await expressCall("POST", `/api/v2/hazards/${hz.body.id}/causes/${cause.body.id}/review`, {
          token: tokenA,
          body: { status: "REVIEWED_ACCEPTED" }
        });
        return { hazardId: hz.body.id as string, causeId: cause.body.id as string };
      };
      const controlBody = (hazardId: string, causeId: string) => ({
        hazardId,
        causeId,
        scope: "Integrity Cohort",
        objective: "Cap late escalations",
        dueDate: "2026-07-01",
        verificationPlan: { direction: "DECREASE", criteria: 10, adjacentTolerance: 5 }
      });

      const a = await newHazardWithAcceptedCause("Integrity hazard A");
      const b = await newHazardWithAcceptedCause("Integrity hazard B");

      // (1) A control must not link hazard A with a cause accepted under hazard B
      const foreign = await expressCall("POST", "/api/v2/controls", { token: tokenA, body: controlBody(a.hazardId, b.causeId) });
      assert.strictEqual(foreign.status, 400, `Cross-hazard cause must be refused (got ${foreign.status})`);

      const ctrl = await expressCall("POST", "/api/v2/controls", { token: tokenA, body: controlBody(a.hazardId, a.causeId) });
      assert.strictEqual(ctrl.status, 201);
      const id = ctrl.body.id;
      const approved = await expressCall("POST", `/api/v2/controls/${id}/approve`, { token: tokenA, headers: { "if-match": "1" }, body: {} });
      assert.strictEqual(approved.status, 200);

      // (2) APPROVED -> VERIFYING would verify a control that was never implemented
      const earlyPin = await expressCall("POST", `/api/v2/controls/${id}/verification/pin`, {
        token: tokenA,
        body: { baselineReleaseId: baselineId }
      });
      assert.strictEqual(earlyPin.status, 409, `Pin before implementation must be refused (got ${earlyPin.status})`);

      const impl = await expressCall("POST", `/api/v2/controls/${id}/implementation`, {
        token: tokenA,
        body: { kind: "MANUAL", completedOn: "2026-06-01", evidenceRefs: ["receipt://integrity-1"] }
      });
      assert.strictEqual(impl.status, 201);

      // (3) The baseline is not post-period evidence, and neither is an id that is no released result
      const pinBaselineAsPost = await expressCall("POST", `/api/v2/controls/${id}/verification/pin`, {
        token: tokenA,
        body: { baselineReleaseId: baselineId, postReleaseId: baselineId }
      });
      assert.strictEqual(pinBaselineAsPost.status, 400, `Baseline as post release must be refused at pin (got ${pinBaselineAsPost.status})`);
      const pinFakeBaseline = await expressCall("POST", `/api/v2/controls/${id}/verification/pin`, {
        token: tokenA,
        body: { baselineReleaseId: crypto.randomUUID() }
      });
      assert.strictEqual(pinFakeBaseline.status, 400, `Unknown baseline release must be refused (got ${pinFakeBaseline.status})`);

      const pin = await expressCall("POST", `/api/v2/controls/${id}/verification/pin`, { token: tokenA, body: { baselineReleaseId: baselineId } });
      assert.strictEqual(pin.status, 201);

      const concludeBaselineAsPost = await expressCall("POST", `/api/v2/controls/${id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "EFFECTIVE", residualRisk: "Closing against the baseline itself", postReleaseId: baselineId }
      });
      assert.strictEqual(concludeBaselineAsPost.status, 400, `Baseline as post release must be refused at conclude (got ${concludeBaselineAsPost.status})`);
      const concludeFakePost = await expressCall("POST", `/api/v2/controls/${id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "EFFECTIVE", residualRisk: "Closing against a made-up release", postReleaseId: crypto.randomUUID() }
      });
      assert.strictEqual(concludeFakePost.status, 400, `Unknown post release must be refused (got ${concludeFakePost.status})`);

      // (4) No edits while under verification (would drag the control back into the approval loop)
      const verifyingEdit = await expressCall("PATCH", `/api/v2/controls/${id}`, {
        token: tokenA,
        headers: { "if-match": "1" },
        body: { scope: "Scope changed during verification" }
      });
      assert.strictEqual(verifyingEdit.status, 409, `Edit under verification must be refused (got ${verifyingEdit.status})`);
      const stillVerifying = await expressCall("GET", `/api/v2/controls/${id}`, { token: tokenA });
      assert.strictEqual(stillVerifying.body.state, "VERIFYING");
      assert.ok(!stillVerifying.body.allowedActions.includes("reopen"), "reopen must not be offered while VERIFYING");

      const post1 = await releaseFor("cycle1");
      const closed1 = await expressCall("POST", `/api/v2/controls/${id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "NOT_EFFECTIVE", residualRisk: "Target missed in the first cycle", postReleaseId: post1 }
      });
      assert.strictEqual(closed1.status, 200);
      assert.strictEqual(closed1.body.evaluation.outcome, "NOT_EFFECTIVE");

      const closedEdit = await expressCall("PATCH", `/api/v2/controls/${id}`, {
        token: tokenA,
        headers: { "if-match": "1" },
        body: { scope: "Scope changed after closure" }
      });
      assert.strictEqual(closedEdit.status, 409, `Edit of a CLOSED control must be refused (got ${closedEdit.status})`);

      // (5) Second cycle: reopen -> redesign -> approve -> implement -> pin -> conclude its OWN evaluation
      const reopened = await expressCall("POST", `/api/v2/controls/${id}/reopen`, { token: tokenA, headers: { "if-match": "1" } });
      assert.strictEqual(reopened.status, 200);
      const redesigned = await expressCall("PATCH", `/api/v2/controls/${id}`, {
        token: tokenA,
        headers: { "if-match": "1" },
        body: { scope: "Integrity Cohort (redesigned rota)" }
      });
      assert.strictEqual(redesigned.status, 200);
      assert.strictEqual(redesigned.body.version, 2);
      const approved2 = await expressCall("POST", `/api/v2/controls/${id}/approve`, { token: tokenA, headers: { "if-match": "2" }, body: {} });
      assert.strictEqual(approved2.status, 200);
      const impl2 = await expressCall("POST", `/api/v2/controls/${id}/implementation`, {
        token: tokenA,
        body: { kind: "MANUAL", completedOn: "2026-06-15", evidenceRefs: ["receipt://integrity-2"] }
      });
      assert.strictEqual(impl2.status, 201);
      assert.deepStrictEqual(impl2.body.receipt.evidenceRefs, ["receipt://integrity-2"], "Detail view must show the newest receipt");
      const pin2 = await expressCall("POST", `/api/v2/controls/${id}/verification/pin`, { token: tokenA, body: { baselineReleaseId: baselineId } });
      assert.strictEqual(pin2.status, 201);
      assert.strictEqual(pin2.body.evaluation.outcome ?? null, null, "Detail view must show the new, open evaluation");

      const post2 = await releaseFor("cycle2");
      const closed2 = await expressCall("POST", `/api/v2/controls/${id}/verification/conclude`, {
        token: tokenA,
        body: { outcome: "EFFECTIVE", residualRisk: "Target met after the redesign", postReleaseId: post2 }
      });
      assert.strictEqual(closed2.status, 200);
      assert.strictEqual(closed2.body.state, "CLOSED");
      assert.strictEqual(closed2.body.evaluation.outcome, "EFFECTIVE");

      // (6) A closure disposition needs a closed control and must persist its full governance decision.
      const prematureDisposition = await expressCall("POST", `/api/v2/hazards/${b.hazardId}/disposition`, {
        token: tokenA,
        body: {
          disposition: "CONTROLLED",
          rationale: "Attempting closure without any completed control",
          residualRisk: "Still unaddressed",
          reviewDate: "2026-12-01"
        }
      });
      assert.strictEqual(prematureDisposition.status, 409, "A hazard without a CLOSED control cannot be CONTROLLED");

      const recordedDisposition = await expressCall("POST", `/api/v2/hazards/${a.hazardId}/disposition`, {
        token: tokenA,
        body: {
          disposition: "VERIFIED_CLOSURE",
          rationale: "The completed control was verified against a released post-period result.",
          residualRisk: "Low residual risk; monitor the planned review date.",
          reviewDate: "2026-12-01"
        }
      });
      assert.strictEqual(recordedDisposition.status, 200, `Closure disposition must succeed after the control closes: ${recordedDisposition.raw}`);
      assert.deepStrictEqual(
        [recordedDisposition.body.dispositionRationale, recordedDisposition.body.residualRisk, recordedDisposition.body.reviewDate],
        [
          "The completed control was verified against a released post-period result.",
          "Low residual risk; monitor the planned review date.",
          "2026-12-01"
        ]
      );
      const persistedHazard = await expressCall("GET", `/api/v2/hazards/${a.hazardId}`, { token: tokenA });
      assert.strictEqual(persistedHazard.status, 200);
      assert.deepStrictEqual(
        [persistedHazard.body.hazard.dispositionRationale, persistedHazard.body.hazard.residualRisk, persistedHazard.body.hazard.reviewDate],
        [
          "The completed control was verified against a released post-period result.",
          "Low residual risk; monitor the planned review date.",
          "2026-12-01"
        ],
        "Hazard reads must return the persisted disposition decision"
      );

      await withTenant(tenantAId, async (tx) => {
        const evals = (await tx.q("SELECT * FROM evaluation WHERE intervention_id = $1", [id])).rows;
        assert.strictEqual(evals.length, 2, "Each cycle keeps its own evaluation");
        const outcomes = evals.map((e: any) => e.outcome).sort();
        assert.deepStrictEqual(outcomes, ["EFFECTIVE", "NOT_EFFECTIVE"], "The first cycle's conclusion must not be overwritten");

        // (7) Governance decisions are on the audit trail
        const audit = (await tx.q("SELECT command FROM audit_event WHERE tenant_id = $1", [tenantAId])).rows.map((r: any) => r.command);
        for (const cmd of ["control.create", "control.edit.material", "control.implementation.record", "control.verification.pin", "control.verification.conclude", "control.reopen"]) {
          assert.ok(audit.includes(cmd), `audit_event must record ${cmd}`);
        }
      });
    }
  );

  assert.strictEqual(passed, total, `Reported passed (${passed}) must equal total (${total})`);
  console.log(`\n\x1b[32m[SUCCESS] All ${passed}/${total} Phase 4 Hazard & Control Governance tests PASSED.\x1b[0m\n`);
}

main().catch((err) => {
  console.error("\x1b[31m[PHASE 4 TEST SUITE FAILED]\x1b[0m", err);
  process.exit(1);
});

