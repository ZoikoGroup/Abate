// backend/tools/test-reconstruction.ts
// Phase 3 Reconstruction Attack Lab (Domain S06 Privacy Compiler)
// Architecture Ref: ZAB-ENG-001 v1.0 / Package B3 & ADR-003
//
// Proves mathematical defense against individual re-identification and differencing attacks:
// 1. Contributor Floor Gate (n < 10 suppressed as UNAVAILABLE; n >= 10 released)
// 2. Parent/Child Cohort Subtraction Attack (residual difference < 5 suppressed)
// 3. Overlapping Cohorts Differencing Attack (symmetric difference < 5 suppressed)
// 4. Advisory Lock Serialization (concurrent racing requests serialized)
// 5. Released Artifact Schema Minimization (zero contributor_count column)
// 6. Least-Privilege Role Boundary (abate_worker cannot read privacy tables)
// 7. Deterministic Arithmetic & Idempotent Query Replay

import assert from "node:assert";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { compileRelease } from "../src/domains/privacy/compile-release";
import { boundaryIntrusionShare } from "../src/domains/measure/boundary-intrusion";
import { registerConnection } from "../src/domains/ingest/connections";
import { ingestBatch } from "../src/domains/ingest/ingest-batch";
import { resolveActor } from "../src/domains/tenant/auth";
import {
  checkPgHealth,
  withTenant,
  withWorker,
  withReleaseCompiler
} from "../src/platform/db/with-tenant";
import { SemanticQuery } from "../src/contracts/release";

console.log("\x1b[36m=== Abate Task Runner: test-reconstruction (Reconstruction Attack Lab) ===\x1b[0m\n");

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
  // Step 1: Seed base two-tenant environment
  await runSetup("Setup: Seed isolated two-tenant environment", async () => {
    const pgLive = await checkPgHealth();
    await seedTwoTenants({ persistToPostgres: pgLive });
  });

  const tenantAId = GOLDEN_01.tenantA.id;
  const pStart = "2026-03-01T00:00:00Z";
  const pEnd = "2026-03-29T00:00:00Z"; // Exactly 28 days (4 weeks) for Class B

  // --------------------------------------------------------------------------
  // TEST 1: Single Individual Isolation Floor Gate (k >= 10)
  // --------------------------------------------------------------------------
  await runTest(
    "Floor Gate: n=9 cohort is suppressed with safe UNAVAILABLE; n=10 cohort releases",
    async () => {
      // 1. Attack 1: Query cohort with 9 members (n = 9)
      const members9 = Array.from({ length: 9 }, (_, i) => `emp-floor-attack-${i + 1}`);
      const qFloorFail: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:team-floor-9",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const res9 = await compileRelease(tenantAId, qFloorFail, members9);
      assert.strictEqual(res9.status, "UNAVAILABLE", "Cohort with 9 contributors must be suppressed");
      assert.strictEqual(res9.code, "NOT_AVAILABLE", "Caller must receive generic safe error code");
      assert.strictEqual(res9.releaseId, undefined, "No releaseId must be issued on suppression");

      // Verify privacy decision recorded reason internally but disclosed nothing
      await withReleaseCompiler(tenantAId, async (tx) => {
        const dec = await tx.q(
          "SELECT outcome, reason_code FROM privacy_decision WHERE tenant_id = $1 ORDER BY decided_at DESC LIMIT 1",
          [tenantAId]
        );
        assert.strictEqual(dec.rows[0].outcome, "SUPPRESSED");
        assert.strictEqual(dec.rows[0].reason_code, "FLOOR");
      });

      // 2. Legitimate query: Cohort with 10 members (n = 10)
      const members10 = Array.from({ length: 10 }, (_, i) => `emp-floor-legit-${i + 1}`);
      const qFloorPass: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:team-floor-10",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const res10 = await compileRelease(tenantAId, qFloorPass, members10);
      assert.strictEqual(res10.status, "RELEASED", "Cohort with 10 contributors must be released");
      assert.ok(res10.releaseId, "Valid releaseId must be issued");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 2: Parent/Child Cohort Subtraction Attack (Residual Gate)
  // --------------------------------------------------------------------------
  await runTest(
    "Residual Gate: Parent (n=14) and Child (n=10) differ by residual 4 and child is suppressed",
    async () => {
      // Parent department: 14 employees
      const parentMembers = Array.from({ length: 14 }, (_, i) => `emp-dept-parent-${i + 1}`);
      const qParent: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:dept-parent-14",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const resParent = await compileRelease(tenantAId, qParent, parentMembers);
      assert.strictEqual(resParent.status, "RELEASED", "Parent department of 14 must be released");

      // Child sub-team: 10 of those 14 employees. Residual difference = 14 - 10 = 4 (< 5)
      const childMembers = parentMembers.slice(0, 10);
      const qChild: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:team-child-10",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const resChild = await compileRelease(tenantAId, qChild, childMembers);
      assert.strictEqual(
        resChild.status,
        "UNAVAILABLE",
        "Child cohort differing by residual 4 from parent must be suppressed to prevent isolating the 4 employees"
      );

      // Verify internal reason was RESIDUAL
      await withReleaseCompiler(tenantAId, async (tx) => {
        const dec = await tx.q(
          "SELECT reason_code FROM privacy_decision WHERE tenant_id = $1 ORDER BY decided_at DESC LIMIT 1",
          [tenantAId]
        );
        assert.strictEqual(dec.rows[0].reason_code, "RESIDUAL");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 3: Overlapping Cohorts Differencing Attack (Symmetric Difference Gate)
  // --------------------------------------------------------------------------
  await runTest(
    "Overlap Gate: Two cohorts sharing 9 members (symmetric diff = 2) trigger suppression",
    async () => {
      // Base team: 9 common members
      const common = Array.from({ length: 9 }, (_, i) => `emp-overlap-common-${i + 1}`);
      const cohortA = [...common, "emp-overlap-unique-A"];
      const cohortB = [...common, "emp-overlap-unique-B"];

      // Query Cohort A (10 members)
      const qA: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:cohort-overlap-A",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const resA = await compileRelease(tenantAId, qA, cohortA);
      assert.strictEqual(resA.status, "RELEASED", "First cohort of 10 must release");

      // Query Cohort B (10 members, differing by only 1 person in each direction: symmetric diff = 2 < 5)
      const qB: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:cohort-overlap-B",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const resB = await compileRelease(tenantAId, qB, cohortB);
      assert.strictEqual(
        resB.status,
        "UNAVAILABLE",
        "Overlapping cohort with symmetric difference < 5 must be suppressed"
      );

      // Verify internal reason was OVERLAP
      await withReleaseCompiler(tenantAId, async (tx) => {
        const dec = await tx.q(
          "SELECT reason_code FROM privacy_decision WHERE tenant_id = $1 ORDER BY decided_at DESC LIMIT 1",
          [tenantAId]
        );
        assert.strictEqual(dec.rows[0].reason_code, "OVERLAP");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 4: Advisory Lock Serialization Under Concurrent Racing Requests
  // --------------------------------------------------------------------------
  await runTest(
    "Serialization: Concurrent racing requests targeting overlapping cohorts are serialized",
    async () => {
      const common = Array.from({ length: 9 }, (_, i) => `emp-race-common-${i + 1}`);
      const cohortRace1 = [...common, "emp-race-1"];
      const cohortRace2 = [...common, "emp-race-2"];

      const q1: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:race-cohort-1",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };
      const q2: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:race-cohort-2",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      // Launch both requests simultaneously
      const [r1, r2] = await Promise.all([
        compileRelease(tenantAId, q1, cohortRace1),
        compileRelease(tenantAId, q2, cohortRace2)
      ]);

      // Exactly one must release, and the other must be suppressed by the disclosure ledger lock
      const statuses = [r1.status, r2.status].sort();
      assert.deepStrictEqual(
        statuses,
        ["RELEASED", "UNAVAILABLE"],
        "Advisory lock must serialize racing requests so that overlap differencing cannot be bypassed"
      );
    }
  );

  // --------------------------------------------------------------------------
  // TEST 5: Released Artifact Schema Minimization (Zero Contributor Count Column)
  // --------------------------------------------------------------------------
  await runTest(
    "Schema Minimization: released_artifact has 0 contributor_count column or individual IDs",
    async () => {
      const legitMembers = Array.from({ length: 12 }, (_, i) => `emp-schema-min-${i + 1}`);
      const qSchema: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:schema-minimization-team",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      const res = await compileRelease(tenantAId, qSchema, legitMembers);
      assert.strictEqual(res.status, "RELEASED");
      const releaseId = res.releaseId!;

      await withTenant(tenantAId, async (tx) => {
        const artRes = await tx.q("SELECT * FROM released_artifact WHERE release_id = $1", [releaseId]);
        assert.strictEqual(artRes.rowCount, 1, "Released artifact row must exist");

        const row = artRes.rows[0];
        // Confirm contributor_count does not exist in the public artifact table
        assert.strictEqual(row.contributor_count, undefined, "released_artifact MUST NOT have contributor_count column");

        // Confirm row has only safe approved public fields
        const keys = Object.keys(row);
        assert(!keys.includes("contributor_count"), "Columns must not include contributor_count");
        assert(!keys.includes("cohort_members"), "Columns must not include cohort_members");
        assert(!keys.includes("subject_pseudonym"), "Columns must not include subject_pseudonym");

        // Confirm value is present and valid
        assert.ok(Number.isFinite(Number(row.value)), "Artifact value must be numeric");
        assert.strictEqual(row.quality, "VALID");
        assert.ok(row.artifact_hash, "Artifact hash must be present");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 6: Least-Privilege Role Boundary (abate_worker cannot read privacy tables)
  // --------------------------------------------------------------------------
  await runTest(
    "Role Boundary: abate_worker fails closed on all privacy tables (metric_snapshot, disclosure_ledger, privacy_decision)",
    async () => {
      const assertWorkerDenied = async (table: string) => {
        let denied = false;
        try {
          const rows = await withWorker(async (tx) => (await tx.q(`SELECT * FROM ${table}`)).rows);
          denied = rows.length === 0;
        } catch (err: any) {
          denied = err?.code === "42501" || /permission denied/i.test(String(err?.message || ""));
        }
        assert.strictEqual(denied, true, `abate_worker MUST NOT be able to read ${table}`);
      };

      await assertWorkerDenied("metric_snapshot");
      await assertWorkerDenied("disclosure_ledger");
      await assertWorkerDenied("privacy_decision");
      await assertWorkerDenied("privacy_release");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 7: Deterministic Arithmetic & Idempotent Query Replay
  // --------------------------------------------------------------------------
  await runTest(
    "Idempotency: Re-submitting identical query returns cached release without duplicate ledger rows",
    async () => {
      const members = Array.from({ length: 11 }, (_, i) => `emp-idempotent-${i + 1}`);
      const q: SemanticQuery = {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:idempotent-cohort",
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      };

      // Initial query
      const res1 = await compileRelease(tenantAId, q, members);
      assert.strictEqual(res1.status, "RELEASED");

      // Count disclosure ledger entries before replay
      let countBefore = 0;
      await withReleaseCompiler(tenantAId, async (tx) => {
        const rows = await tx.q("SELECT id FROM disclosure_ledger WHERE tenant_id = $1", [tenantAId]);
        countBefore = rows.rowCount ?? 0;
      });

      // Second identical query
      const res2 = await compileRelease(tenantAId, q, members);
      assert.strictEqual(res2.status, "RELEASED");
      assert.strictEqual(res2.releaseId, res1.releaseId, "Must return identical release ID on cache replay");

      // Count disclosure ledger entries after replay: must not increase
      await withReleaseCompiler(tenantAId, async (tx) => {
        const rows = await tx.q("SELECT id FROM disclosure_ledger WHERE tenant_id = $1", [tenantAId]);
        assert.strictEqual(rows.rowCount, countBefore, "Disclosure ledger must not grow on query replay");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 8: CalendarCadence Non-WORK Intervals Must Not Double-Count WORK Facts
  // --------------------------------------------------------------------------
  await runTest(
    "Measurement Integrity: CalendarCadence non-WORK facts (AFTER_HOURS_CALL / MEETING_BLOCK) do not inflate WORK totals in compileRelease",
    async () => {
      const baseMembers = Array.from({ length: 10 }, (_, i) => `emp-cal-guard-base-${i + 1}`);
      const baseRes = await compileRelease(
        tenantAId,
        {
          metricId: "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: "org:cal-guard-baseline",
          periodStart: pStart,
          periodEnd: pEnd,
          releaseClass: "CLASS_B"
        },
        baseMembers
      );
      assert.strictEqual(baseRes.status, "RELEASED");

      let baseVal = 0;
      await withTenant(tenantAId, async (tx) => {
        const row = (await tx.q("SELECT value FROM released_artifact WHERE release_id = $1", [baseRes.releaseId])).rows[0];
        baseVal = Number(row.value);
      });

      const who = {
        tenantId: tenantAId,
        subject: "auth0|user-tenant-a-risk-owner",
        purpose: GOLDEN_01.tenantA.defaultPurpose,
        role: "RISK_OWNER"
      };
      const actor = await resolveActor(tenantAId, who.subject);
      const calConn = await registerConnection({
        who,
        actor,
        input: {
          source: "CalendarCadence",
          contractId: "00000000-0000-4000-a005-000000000002",
          expectedCadenceSeconds: 3600
        },
        idempotencyKey: `recon-cal-conn-${crypto.randomUUID()}`
      });

      const batchKey = `recon-cal-batch-${crypto.randomUUID()}`;
      const calIngest = await ingestBatch({
        who,
        actor,
        connectorSource: "CalendarCadence",
        batch: {
          connectionId: calConn.body.id,
          batchId: batchKey,
          items: [
            {
              recordId: `cal-guard-afterhours-${crypto.randomUUID().slice(0, 8)}`,
              revision: 1,
              subjectRef: "emp-cal-guard-after-01",
              startUtc: "2026-03-04T20:00:00Z",
              endUtc: "2026-03-04T23:30:00Z",
              workTz: "Europe/London",
              kind: "AFTER_HOURS_CALL"
            },
            {
              recordId: `cal-guard-meeting-${crypto.randomUUID().slice(0, 8)}`,
              revision: 1,
              subjectRef: "emp-cal-guard-after-02",
              startUtc: "2026-03-05T21:00:00Z",
              endUtc: "2026-03-05T23:00:00Z",
              workTz: "Europe/London",
              kind: "MEETING_BLOCK"
            }
          ]
        },
        idempotencyKey: batchKey
      });
      assert.strictEqual(calIngest.body.accepted, 2);

      const postMembers = Array.from({ length: 10 }, (_, i) => `emp-cal-guard-post-${i + 1}`);
      const postRes = await compileRelease(
        tenantAId,
        {
          metricId: "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: "org:cal-guard-post-calendar",
          periodStart: pStart,
          periodEnd: pEnd,
          releaseClass: "CLASS_B"
        },
        postMembers
      );
      assert.strictEqual(postRes.status, "RELEASED");

      await withTenant(tenantAId, async (tx) => {
        const postRow = (await tx.q("SELECT value FROM released_artifact WHERE release_id = $1", [postRes.releaseId])).rows[0];
        assert.strictEqual(
          Number(postRow.value),
          baseVal,
          "CalendarCadence non-WORK intervals MUST NOT affect BOUNDARY_INTRUSION_SHARE compiled from WORK facts"
        );
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 8b: Cohort Scoping (measurement reads only the cohort's own facts)
  // --------------------------------------------------------------------------
  await runTest(
    "Cohort Scoping: release measures only the cohort's facts, and the floor applies to the people actually measured",
    async () => {
      const who = {
        tenantId: tenantAId,
        subject: "auth0|user-tenant-a-risk-owner",
        purpose: GOLDEN_01.tenantA.defaultPurpose,
        role: "RISK_OWNER"
      };
      const actor = await resolveActor(tenantAId, who.subject);
      const conn = await registerConnection({
        who,
        actor,
        input: {
          source: "ZoikoTime",
          contractId: "00000000-0000-4000-a005-000000000001",
          expectedCadenceSeconds: 3600
        },
        idempotencyKey: `recon-scope-conn-${crypto.randomUUID()}`
      });

      const run = crypto.randomUUID().slice(0, 8);
      const nightRefs = Array.from({ length: 10 }, (_, i) => `emp-scope-night-${run}-${i + 1}`);
      const dayRefs = [`emp-scope-day-${run}-1`, `emp-scope-day-${run}-2`];
      const interval = (ref: string, start: string, end: string) => ({
        recordId: `scope-${ref}`,
        revision: 1,
        subjectRef: ref,
        startUtc: start,
        endUtc: end,
        workTz: "UTC",
        kind: "WORK" as const
      });

      const batchKey = `recon-scope-batch-${crypto.randomUUID()}`;
      const ingest = await ingestBatch({
        who,
        actor,
        batch: {
          connectionId: conn.body.id,
          batchId: batchKey,
          items: [
            // Night cohort: every minute outside 09:00-17:00 UTC
            ...nightRefs.map((ref) => interval(ref, "2026-03-10T20:00:00Z", "2026-03-10T21:00:00Z")),
            // Two day workers outside the night cohort: every minute inside the schedule
            ...dayRefs.map((ref) => interval(ref, "2026-03-11T10:00:00Z", "2026-03-11T11:00:00Z"))
          ]
        },
        idempotencyKey: batchKey
      });
      assert.strictEqual(ingest.body.accepted, 12);

      const query = (cohortRef: string): SemanticQuery => ({
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef,
        periodStart: pStart,
        periodEnd: pEnd,
        releaseClass: "CLASS_B"
      });

      // (a) The night cohort's value must not be diluted by the day workers' in-schedule hours
      const nightRes = await compileRelease(tenantAId, query(`org:scope-night-${run}`), nightRefs);
      assert.strictEqual(nightRes.status, "RELEASED");
      await withTenant(tenantAId, async (tx) => {
        const row = (await tx.q("SELECT value FROM released_artifact WHERE release_id = $1", [nightRes.releaseId])).rows[0];
        assert.strictEqual(Number(row.value), 100, "Night cohort must measure only its own facts (100% outside schedule)");
      });

      // (b) 10 members pass the membership floor, but only the 2 day workers have facts: releasing would expose them
      const padded = [...dayRefs, ...Array.from({ length: 8 }, (_, i) => `emp-scope-nodata-${run}-${i + 1}`)];
      const pairRes = await compileRelease(tenantAId, query(`org:scope-pair-${run}`), padded);
      assert.strictEqual(pairRes.status, "UNAVAILABLE", "A cohort whose measured contributors are under 10 must be suppressed");
      assert.strictEqual(pairRes.code, "NOT_AVAILABLE");
      await withReleaseCompiler(tenantAId, async (tx) => {
        const dec = await tx.q(
          "SELECT outcome, reason_code FROM privacy_decision WHERE tenant_id = $1 ORDER BY decided_at DESC LIMIT 1",
          [tenantAId]
        );
        assert.strictEqual(dec.rows[0].outcome, "SUPPRESSED");
        assert.strictEqual(dec.rows[0].reason_code, "FLOOR");
      });
    }
  );

  // --------------------------------------------------------------------------
  // TEST 9: Phase 3 Edge-Case Lab (Approved Night Shift Across Midnight & DST)
  // --------------------------------------------------------------------------
  await runTest(
    "Edge-Case Lab: Approved night shift crossing midnight & DST spring-forward/fall-back preserve exact denominator",
    () => {
      // (a) Approved night shift crossing midnight: 22:00 UTC day 1 -> 06:00 UTC day 2 (8 hours)
      const nightSchedule = [
        {
          start: Date.parse("2026-03-10T22:00:00Z"),
          end: Date.parse("2026-03-11T06:00:00Z")
        }
      ];
      // Work strictly inside the approved night shift across midnight -> 0% intrusion
      const inShiftWork = [
        {
          start: Date.parse("2026-03-10T22:00:00Z"),
          end: Date.parse("2026-03-11T06:00:00Z")
        }
      ];
      const nightClean = boundaryIntrusionShare(inShiftWork, nightSchedule);
      assert.strictEqual(nightClean.quality, "VALID");
      assert.strictEqual(nightClean.value, 0, "Approved night shift crossing midnight must yield 0% intrusion");

      // Work 22:00 -> 08:00 (10h total, 8h inside approved night shift, 2h outside -> 20%)
      const nightWithOverrun = [
        {
          start: Date.parse("2026-03-10T22:00:00Z"),
          end: Date.parse("2026-03-11T08:00:00Z")
        }
      ];
      const nightOverrunRes = boundaryIntrusionShare(nightWithOverrun, nightSchedule);
      assert.strictEqual(nightOverrunRes.quality, "VALID");
      assert.strictEqual(nightOverrunRes.value, 20, "2h overrun on 8h approved night shift must yield exact 20% intrusion");

      // (b) DST Spring-Forward (Europe/London 2026-03-29: 01:00 UTC jumps to 02:00 BST -> 23h local day)
      // UTC elapsed instants remain exact: 7h scheduled (22:00 UTC -> 05:00 UTC) + 1h outside (05:00 -> 06:00 UTC) = 12.5%
      const dstSpringSched = [
        {
          start: Date.parse("2026-03-28T22:00:00Z"),
          end: Date.parse("2026-03-29T05:00:00Z")
        }
      ];
      const dstSpringWork = [
        {
          start: Date.parse("2026-03-28T22:00:00Z"),
          end: Date.parse("2026-03-29T06:00:00Z")
        }
      ];
      const springRes = boundaryIntrusionShare(dstSpringWork, dstSpringSched);
      assert.strictEqual(springRes.quality, "VALID");
      assert.strictEqual(springRes.value, 12.5, "DST spring-forward UTC math must yield exact 12.5% without phantom hour");

      // (c) DST Fall-Back (Europe/London 2026-10-25: 01:00 BST repeats as 01:00 GMT -> 25h local day)
      // UTC elapsed instants remain exact: 9h scheduled (22:00 UTC -> 07:00 UTC) + 1h outside (07:00 -> 08:00 UTC) = 10%
      const dstFallSched = [
        {
          start: Date.parse("2026-10-24T22:00:00Z"),
          end: Date.parse("2026-10-25T07:00:00Z")
        }
      ];
      const dstFallWork = [
        {
          start: Date.parse("2026-10-24T22:00:00Z"),
          end: Date.parse("2026-10-25T08:00:00Z")
        }
      ];
      const fallRes = boundaryIntrusionShare(dstFallWork, dstFallSched);
      assert.strictEqual(fallRes.quality, "VALID");
      assert.strictEqual(fallRes.value, 10, "DST fall-back UTC math must yield exact 10% without double-counting repeated hour");
    }
  );

  // --------------------------------------------------------------------------
  // TEST 10: Membership-Backed Cohort Resolves principal.external_subject
  // --------------------------------------------------------------------------
  await runTest(
    "Membership-Backed Cohort: org:<uuid> without customCohortMembers resolves principal.external_subject and measures ingested work facts",
    async () => {
      const who = {
        tenantId: tenantAId,
        subject: "auth0|user-tenant-a-risk-owner",
        purpose: GOLDEN_01.tenantA.defaultPurpose,
        role: "RISK_OWNER"
      };
      const actor = await resolveActor(tenantAId, who.subject);
      const conn = await registerConnection({
        who,
        actor,
        input: {
          source: "ZoikoTime",
          contractId: "00000000-0000-4000-a005-000000000001",
          expectedCadenceSeconds: 3600
        },
        idempotencyKey: `recon-org-conn-${crypto.randomUUID()}`
      });

      const run = crypto.randomUUID().slice(0, 8);
      // Seeded org 00000000-0000-4000-a001-000000000001 has 16 principals:
      // auth0|user-tenant-a-risk-owner and auth0|user-tenant-a-member-002..016
      const seededSubjects = [
        "auth0|user-tenant-a-risk-owner",
        ...Array.from({ length: 15 }, (_, i) => `auth0|user-tenant-a-member-${String(i + 2).padStart(3, "0")}`)
      ];
      // Ingest 100% outside-schedule work for all 16 seeded principals inside the seeded
      // effective_membership window (seedTwoTenants sets valid_from = now - 90 days) and
      // already ended (periodEnd = now - 2 days, span = 31 days >= 28d Class B floor).
      const winEndMs = Date.now() - 2 * 24 * 3600 * 1000;
      const winStartMs = winEndMs - 31 * 24 * 3600 * 1000;
      const factDayIso = new Date(winEndMs - 5 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const febStart = new Date(winStartMs).toISOString();
      const febEnd = new Date(winEndMs).toISOString();
      const batchKey = `recon-org-batch-${crypto.randomUUID()}`;
      const ingest = await ingestBatch({
        who,
        actor,
        batch: {
          connectionId: conn.body.id,
          batchId: batchKey,
          items: seededSubjects.map((sub, idx) => ({
            recordId: `org-ext-${run}-${idx}`,
            revision: 1,
            subjectRef: sub,
            startUtc: `${factDayIso}T20:00:00Z`,
            endUtc: `${factDayIso}T21:00:00Z`,
            workTz: "UTC",
            kind: "WORK" as const
          }))
        },
        idempotencyKey: batchKey
      });
      assert.strictEqual(ingest.body.accepted, 16);

      // Query WITHOUT customCohortMembers (staging/production path)
      const orgRes = await compileRelease(tenantAId, {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        metricVersion: 1,
        cohortRef: "org:00000000-0000-4000-a001-000000000001",
        periodStart: febStart,
        periodEnd: febEnd,
        releaseClass: "CLASS_B"
      });
      assert.strictEqual(orgRes.status, "RELEASED");
      await withTenant(tenantAId, async (tx) => {
        const row = (await tx.q("SELECT value FROM released_artifact WHERE release_id = $1", [orgRes.releaseId])).rows[0];
        assert.strictEqual(
          Number(row.value),
          100,
          "Membership-backed org cohort must resolve principal.external_subject and compute 100% outside-schedule share (not 25% golden fallback)"
        );
      });

      // Review 1(b): Prove raw external_subject values NEVER reach logs, disclosure_ledger, or release responses
      const canarySubject = "auth0|user-tenant-a-member-002";
      await withReleaseCompiler(tenantAId, async (tx) => {
        const ledger = (await tx.q("SELECT cohort_members, contributor_set, cohort_set_hash FROM disclosure_ledger WHERE tenant_id = $1", [tenantAId])).rows;
        const serializedLedger = JSON.stringify(ledger);
        assert.ok(!serializedLedger.includes(canarySubject), "Raw external_subject MUST NEVER appear in disclosure_ledger");
        const artifacts = (await tx.q("SELECT * FROM released_artifact WHERE release_id = $1", [orgRes.releaseId])).rows;
        assert.ok(!JSON.stringify(artifacts).includes(canarySubject), "Raw external_subject MUST NEVER appear in released_artifact");
      });
    }
  );

  assert.strictEqual(passed, total, `Reported passed (${passed}) must equal total (${total})`);
  console.log(`\n\x1b[32m[SUCCESS] All ${passed}/${total} Reconstruction Attack Lab tests PASSED.\x1b[0m\n`);
}

main().catch((err) => {
  console.error("\x1b[31m[RECONSTRUCTION LAB FAILED]\x1b[0m", err);
  process.exit(1);
});

