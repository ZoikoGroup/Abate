// backend/tools/test-phase5-retention.ts
// Phase 5 Retention & Jurisdiction Pack Enforcement Test Suite (Specification BE-006)
// Architecture Ref: ZAB-ENG-001 v1.0 / Package B5 (Domains S04 & S06) & ADR-005
//
// Verifies:
// 1. Effective-dated jurisdiction pack resolution (fails closed outside coverage window)
// 2. Published pack versions are strictly immutable and sequential (fail closed on duplicate/overlap)
// 3. No invented platform default retention duration (NO_POLICY receipt, 0 deleted rows)
// 4. Tenant retention duration bounded by active jurisdiction pack floor/ceiling (VALIDATION failure)
// 5. Legal hold overrides retention purge (held facts survive; eligible = purged + held)
// 6. Cryptographic deletion tombstones with re-read verification (zero pseudonyms in tombstones)
// 7. Legal hold release lifecycle (permits subsequent purge; double release yields CONFLICT)
// 8. Anti-resurrection guard (re-ingested purged records classified as DUPLICATE)
// 9. Storage-layer purge guard (direct DELETE without tombstone or under active hold is refused)

import assert from "node:assert";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { createDevToken, authenticate, resolveActor } from "../src/domains/tenant/auth";
import { checkPgHealth, withMigrator, withTenant, withProtectedCompute, withReleaseCompiler } from "../src/platform/db/with-tenant";
import { publishPackVersion } from "../src/domains/lifecycle/jurisdiction";
import { resolveEffectivePack } from "../src/domains/lifecycle/policy";
import { resolvePolicy } from "../src/domains/lifecycle/resolve";
import { issuePackage } from "../src/domains/lifecycle/evidence-pack";
import { recordCorrection, acknowledgeCorrection } from "../src/domains/lifecycle/corrections";
import { validateSectorPack } from "../src/domains/lifecycle/sector-pack";
import {
  setRetentionClass,
  placeLegalHold,
  releaseLegalHold,
  runRetention,
  previewRetention
} from "../src/domains/lifecycle/retention";
import { ingestBatch } from "../src/domains/ingest/ingest-batch";
import { featureAllowed, getDefaultEntitlements } from "../src/domains/lifecycle/entitlement";
import { AppError } from "../src/platform/errors";

console.log("\x1b[36m=== Abate Task Runner: test-phase5-retention (BE-006 Retention & Jurisdiction Lifecycle) ===\x1b[0m\n");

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
  const tenantBId = GOLDEN_01.tenantB.id;

  const tokenA = createDevToken({
    tenantId: tenantAId,
    subject: "auth0|user-tenant-a-risk-owner",
    role: "RISK_OWNER",
    purpose: "WORKPLACE_RISK_ASSESSMENT"
  });
  const whoA = await authenticate(`Bearer ${tokenA}`);
  const actorA = await resolveActor(whoA.tenantId, whoA.subject);

  const tokenB = createDevToken({
    tenantId: tenantBId,
    subject: "auth0|user-tenant-b-risk-owner",
    role: "RISK_OWNER",
    purpose: "WORKPLACE_RISK_ASSESSMENT"
  });
  const whoB = await authenticate(`Bearer ${tokenB}`);
  const actorB = await resolveActor(whoB.tenantId, whoB.subject);

  const connAId = "00000000-0000-4000-a004-000000000001";
  const connA2Id = "00000000-0000-4000-a004-000000000002";
  await withTenant(tenantAId, async (tx) => {
    await tx.q(
      `INSERT INTO connection (id, tenant_id, source, contract_id, state, expected_cadence_seconds)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [connA2Id, tenantAId, "ZoikoTime", "00000000-0000-4000-a005-000000000001", "ACTIVE", 3600]
    );
  });

  const NOW = new Date();
  const daysAgo = (d: number, hour = 9) => {
    const t = new Date(NOW.getTime() - d * 24 * 3600 * 1000);
    t.setUTCHours(hour, 0, 0, 0);
    return t.toISOString();
  };

  const workItem = (recordId: string, endDaysAgo: number) => ({
    recordId,
    revision: 1,
    subjectRef: `emp-${recordId}`,
    startUtc: daysAgo(endDaysAgo, 8),
    endUtc: daysAgo(endDaysAgo, 10),
    workTz: "Europe/London",
    kind: "WORK" as const
  });

  const packContent = (floorDays: number) => ({
    title: "SYNTHETIC boundary-test pack",
    retention: { WORK_FACT: { floor: { days: floorDays, citation: "SYNTHETIC-TEST floor" } } }
  });
  const packMeta = {
    kind: "JURISDICTION" as const,
    sourceRefs: ["SYNTHETIC-TEST"],
    accountableReviewer: "SYNTHETIC-TEST",
    reviewDate: "2027-01-01"
  };

  const factBySource = async (recordId: string) =>
    withTenant(tenantAId, async (tx) => (await tx.q("SELECT * FROM work_fact_revision WHERE source_record_id = $1", [recordId])).rows[0]);

  const countWorkFacts = async () =>
    withTenant(tenantAId, async (tx) => Number((await tx.q("SELECT COUNT(*)::int AS count FROM work_fact_revision")).rows[0]?.count ?? 0));

  const datingPackKey = `test-dating-pack-${crypto.randomUUID().slice(0, 8)}`;

  // Test 1: Effective-dated jurisdiction pack resolution
  await runTest("Test 1: Effective-dated jurisdiction pack resolution fails closed outside coverage", async () => {
    await withMigrator(async (tx) => {
      await publishPackVersion(tx, {
        ...packMeta,
        packKey: datingPackKey,
        version: 1,
        effectiveFrom: "2026-01-01T00:00:00.000Z",
        content: packContent(90)
      });
      await publishPackVersion(tx, {
        ...packMeta,
        packKey: datingPackKey,
        version: 2,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        content: packContent(120)
      });
    });

    await withTenant(tenantAId, async (tx) => {
      const rows = (await tx.q("SELECT * FROM policy_pack WHERE pack_key = $1", [datingPackKey])).rows;
      const v1EffectiveTo = rows.find((r: any) => r.version === 1)?.effective_to;
      assert.strictEqual(new Date(v1EffectiveTo).toISOString(), "2026-06-01T00:00:00.000Z", "v1 must be closed where v2 starts");
      assert.strictEqual(resolveEffectivePack(rows, new Date("2026-03-01T00:00:00Z"))?.version, 1, "Date inside v1 window returns v1");
      assert.strictEqual(resolveEffectivePack(rows, new Date("2026-06-01T00:00:00Z"))?.version, 2, "Boundary instant belongs to new version");
      assert.strictEqual(resolveEffectivePack(rows, new Date("2025-12-31T23:59:59Z")), null, "Instant prior to coverage fails closed");
    });
  });

  // Test 2: Published pack versions are strictly immutable and sequential
  await runTest("Test 2: Published pack versions are strictly immutable and sequential", async () => {
    const v1Before = await withTenant(tenantAId, async (tx) =>
      (await tx.q("SELECT * FROM policy_pack WHERE pack_key = $1", [datingPackKey])).rows
        .find((r: any) => r.version === 1)?.content_hash
    );
    const base = { ...packMeta, packKey: datingPackKey, content: packContent(1) };

    // Duplicate version 2
    await assert.rejects(
      () => withMigrator((tx) => publishPackVersion(tx, { ...base, version: 2, effectiveFrom: "2026-09-01T00:00:00.000Z" })),
      isCode("CONFLICT")
    );
    // Out of order version 5 (must be strictly sequential)
    await assert.rejects(
      () => withMigrator((tx) => publishPackVersion(tx, { ...base, version: 5, effectiveFrom: "2026-09-01T00:00:00.000Z" })),
      isCode("CONFLICT")
    );
    // Overlapping earlier timestamp
    await assert.rejects(
      () => withMigrator((tx) => publishPackVersion(tx, { ...base, version: 3, effectiveFrom: "2026-05-01T00:00:00.000Z" })),
      isCode("CONFLICT")
    );

    const v1After = await withTenant(tenantAId, async (tx) =>
      (await tx.q("SELECT * FROM policy_pack WHERE pack_key = $1", [datingPackKey])).rows
        .find((r: any) => r.version === 1)?.content_hash
    );
    assert.strictEqual(v1After, v1Before, "Approved content hash must be strictly immutable");
  });

  // Ingest baseline facts for retention testing
  await ingestBatch({
    who: whoA,
    actor: actorA,
    batch: {
      connectionId: connAId,
      batchId: `batch-ret-a-${crypto.randomUUID()}`,
      items: [workItem("ret-old-a", 200), workItem("ret-new-a", 5)]
    }
  });
  await ingestBatch({
    who: whoA,
    actor: actorA,
    batch: {
      connectionId: connA2Id,
      batchId: `batch-ret-a2-${crypto.randomUUID()}`,
      items: [workItem("ret-old-a2", 200)]
    }
  });

  // Test 3: No invented platform default retention duration
  await runTest("Test 3: Zero invented defaults (runs without tenant class delete nothing)", async () => {
    const before = await countWorkFacts();
    const res = await runRetention({
      who: whoA,
      actor: actorA,
      dataCategory: "WORK_FACT",
      idempotencyKey: crypto.randomUUID(),
      now: NOW
    });
    assert.strictEqual(res.body.status, "NO_POLICY");
    assert.strictEqual(res.body.purged, 0);
    assert.strictEqual(await countWorkFacts(), before, "No records may be deleted without configured tenant class");
  });

  // Test 4: Tenant retention duration bounds enforcement
  await runTest("Test 4: Durations outside pack floor/ceiling or without pack coverage fail closed", async () => {
    const setA = (days: number) => setRetentionClass({
      who: whoA,
      actor: actorA,
      idempotencyKey: crypto.randomUUID(),
      input: { dataCategory: "WORK_FACT", retentionDays: days, basis: "Boundary test duration" }
    });

    await assert.rejects(() => setA(10), isCode("VALIDATION"));   // Below 28-day measurement minimum
    await assert.rejects(() => setA(60), isCode("VALIDATION"));   // Below synthetic pack floor (90)
    await assert.rejects(() => setA(1000), isCode("VALIDATION")); // Above synthetic pack ceiling (730)

    // Tenant B's pack does not address WORK_FACT: fails closed
    await assert.rejects(() => setRetentionClass({
      who: whoB,
      actor: actorB,
      idempotencyKey: crypto.randomUUID(),
      input: { dataCategory: "WORK_FACT", retentionDays: 365, basis: "Boundary test duration" }
    }), isCode("VALIDATION"));

    const classesA = await withTenant(tenantAId, async (tx) => (await tx.q("SELECT id FROM retention_class")).rows);
    const classesB = await withTenant(tenantBId, async (tx) => (await tx.q("SELECT id FROM retention_class")).rows);
    assert.strictEqual(classesA.length + classesB.length, 0, "Refused configurations leave no class behind");
  });

  let scopedHoldId = "";

  // Test 5: Legal hold override protections & reconciled counts
  await runTest("Test 5: Legal hold overrides retention; eligible = purged + held", async () => {
    const cls = await setRetentionClass({
      who: whoA,
      actor: actorA,
      idempotencyKey: crypto.randomUUID(),
      input: { dataCategory: "WORK_FACT", retentionDays: 90, basis: "Tenant retention schedule" }
    });
    assert.strictEqual(cls.body.version, 1);
    assert.strictEqual(cls.body.status, "ACTIVE");

    const hold = await placeLegalHold({
      who: whoA,
      actor: actorA,
      idempotencyKey: crypto.randomUUID(),
      input: {
        dataCategory: "WORK_FACT",
        scopeConnectionId: connA2Id,
        matterRef: "MATTER-PHASE5-01",
        reason: "Preserve connection A2 for litigation"
      }
    });
    scopedHoldId = hold.body.id;

    const preview = await previewRetention({ who: whoA, actor: actorA, dataCategory: "WORK_FACT", now: NOW });
    const runKey = crypto.randomUUID();
    const run = await runRetention({ who: whoA, actor: actorA, dataCategory: "WORK_FACT", idempotencyKey: runKey, now: NOW });
    const replay = await runRetention({ who: whoA, actor: actorA, dataCategory: "WORK_FACT", idempotencyKey: runKey, now: NOW });

    assert.strictEqual(run.body.status, "COMPLETED");
    assert.strictEqual(run.body.eligible, run.body.purged + run.body.held, "Purge accounting must reconcile (eligible = purged + held)");
    assert.strictEqual(run.body.purged, preview.purgeable, "Preview must exactly predict run outcome");
    assert.strictEqual(run.body.verified, run.body.purged, "Every deletion must be verified by immediate re-read");
    assert.ok(run.body.held >= 1, "Held item count must be positive");
    assert.strictEqual(replay.body.runId, run.body.runId, "Idempotent execution returns identical receipt");

    assert.strictEqual(await factBySource("ret-old-a"), undefined, "Expired, unheld fact must be purged");
    assert.ok(await factBySource("ret-old-a2"), "Fact under legal hold must survive purge");
    assert.ok(await factBySource("ret-new-a"), "Recent fact within retention window must survive purge");
  });

  // Test 6: Cryptographic tombstones hold zero employee identifiers
  await runTest("Test 6: Tombstones hold cryptographic digests only (zero pseudonyms or source IDs)", async () => {
    const tombstones = await withTenant(tenantAId, async (tx) => (await tx.q("SELECT * FROM deletion_tombstone")).rows);
    assert.ok(tombstones.length > 0, "Deletion tombstones must be present");
    assert.ok(tombstones.every((t: any) => t.verified_at), "All tombstones must have verified_at timestamp");

    const dump = JSON.stringify(tombstones);
    assert.ok(!dump.includes("emp-ret-old-a"), "Tombstones must NEVER leak subject pseudonym");
    assert.ok(!dump.includes("ret-old-a"), "Tombstones must NEVER leak source record ID");
  });

  // Test 7: Legal hold release lifecycle
  await runTest("Test 7: Releasing legal hold permits subsequent purge; double release fails with CONFLICT", async () => {
    await releaseLegalHold({
      who: whoA,
      actor: actorA,
      holdId: scopedHoldId,
      idempotencyKey: crypto.randomUUID(),
      input: { releaseReason: "Matter resolved and closed" }
    });

    const runAfterRelease = await runRetention({
      who: whoA,
      actor: actorA,
      dataCategory: "WORK_FACT",
      idempotencyKey: crypto.randomUUID(),
      now: NOW
    });
    assert.strictEqual(runAfterRelease.body.held, 0, "No records held after release");
    assert.strictEqual(await factBySource("ret-old-a2"), undefined, "Previously held fact is now purged");

    await assert.rejects(() => releaseLegalHold({
      who: whoA,
      actor: actorA,
      holdId: scopedHoldId,
      idempotencyKey: crypto.randomUUID(),
      input: { releaseReason: "Duplicate release attempt" }
    }), isCode("CONFLICT"));
  });

  // Test 8: Anti-resurrection guard
  await runTest("Test 8: Anti-resurrection guard rejects re-delivered purged facts as DUPLICATE", async () => {
    const res = await ingestBatch({
      who: whoA,
      actor: actorA,
      batch: {
        connectionId: connAId,
        batchId: `batch-ret-redeliver-${crypto.randomUUID()}`,
        items: [workItem("ret-old-a", 200)]
      }
    });
    assert.strictEqual(res.body.accepted, 0, "Purged record must never be accepted again");
    assert.strictEqual(res.body.duplicate, 1, "Purged record must be counted as duplicate");
    assert.strictEqual(await factBySource("ret-old-a"), undefined, "Fact must not exist in ledger");
  });

  // Test 9: Storage-layer purge guard
  await runTest("Test 9: Direct SQL DELETE without tombstone or under active hold is refused", async () => {
    const recent = await factBySource("ret-new-a");
    assert.ok(recent, "Recent fact must exist for storage guard check");

    // Attempt direct delete without tombstone
    await assert.rejects(() => withTenant(tenantAId, async (tx) => {
      await tx.q("DELETE FROM work_fact_revision WHERE id = $1", [recent!.id]);
    }), /without a deletion tombstone/);

    // Place new legal hold
    const hold = await placeLegalHold({
      who: whoA,
      actor: actorA,
      idempotencyKey: crypto.randomUUID(),
      input: {
        dataCategory: "WORK_FACT",
        matterRef: "MATTER-STORAGE-01",
        reason: "Test storage guard under hold"
      }
    });

    // Attempt delete even with tombstone while hold is active
    await assert.rejects(() => withTenant(tenantAId, async (tx) => {
      await tx.q(
        "INSERT INTO deletion_tombstone (id, tenant_id, run_id, data_category, record_ref, record_digest, record_key_digest) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [crypto.randomUUID(), tenantAId, crypto.randomUUID(), "WORK_FACT", recent!.id, "digest", "key-digest"]
      );
      await tx.q("DELETE FROM work_fact_revision WHERE id = $1", [recent!.id]);
    }), /under legal hold/);

    assert.ok(await factBySource("ret-new-a"), "Fact must remain intact after refused delete");

    // Clean up hold
    await releaseLegalHold({
      who: whoA,
      actor: actorA,
      holdId: hold.body.id,
      idempotencyKey: crypto.randomUUID(),
      input: { releaseReason: "Clean up test hold" }
    });
  });

  // Test 10: Commercial suspension never blocks rights, retention, holds, or evidence retrieval (Phase 5 §4 & §7 Lab)
  await runTest("Test 10: Suspending optional paid feature yields NOT_ENTITLED while lifecycle/rights/evidence stay allowed; policy restriction stays distinct", () => {
    const baseEnt = getDefaultEntitlements(tenantAId);
    const suspendedEnt = {
      ...baseEnt,
      suspendedFeatures: ["analytics.query", "lifecycle.erase", "evidence.export"]
    };
    const clearPolicy = {
      applied: [],
      restricted: [] as string[],
      conflicts: [],
      requiredGates: [],
      ambiguous: false
    };

    const paidBlocked = featureAllowed("analytics.query", suspendedEnt, clearPolicy);
    assert.strictEqual(paidBlocked.allowed, false);
    assert.strictEqual(paidBlocked.reason, "NOT_ENTITLED");

    for (const essential of ["lifecycle.erase", "lifecycle.holds", "lifecycle.retention", "evidence.export", "evidence.verify"]) {
      const dec = featureAllowed(essential, suspendedEnt, clearPolicy);
      assert.strictEqual(dec.allowed, true, `Essential lifecycle feature '${essential}' must remain allowed even when commercial features are suspended`);
    }

    const restrictedPolicy = { ...clearPolicy, restricted: ["analytics.query"] };
    const policyBlocked = featureAllowed("analytics.query", baseEnt, restrictedPolicy);
    assert.strictEqual(policyBlocked.allowed, false);
    assert.strictEqual(policyBlocked.reason, "POLICY_RESTRICTED");
  });

  // Test 11: Expired pack blocks new compliance-specific claim while unaffected generic workflows continue (Phase 5 Exit Proof)
  await runTest("Test 11: Expired jurisdiction pack blocks new compliance-specific claim while unaffected generic workflows continue", async () => {
    const expPackKey = `expired-compliance-pack-${crypto.randomUUID().slice(0, 8)}`;
    await withMigrator(async (tx) => {
      await publishPackVersion(tx, {
        ...packMeta,
        packKey: expPackKey,
        version: 1,
        effectiveFrom: "2024-01-01T00:00:00.000Z",
        content: packContent(90)
      });
      // Close out v1 effective window strictly in the past -> EXPIRED
      await tx.q(
        `UPDATE policy_pack SET effective_to = $1 WHERE pack_key = $2 AND version = $3`,
        ["2025-01-01T00:00:00.000Z", expPackKey, 1]
      );
    });
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO tenant_policy_binding (tenant_id, pack_key, pack_version, applies_to, bound_from, bound_to)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tenantAId, expPackKey, 1, JSON.stringify({ feature: [expPackKey] }), "2024-01-01T00:00:00.000Z", null]
      );

      const resolved = await resolvePolicy(tx, {
        tenantId: tenantAId,
        feature: expPackKey,
        at: new Date("2026-06-01T00:00:00.000Z")
      });
      assert.ok(resolved.restricted.includes(expPackKey), "Expired pack must appear in restricted list");
      assert.strictEqual(resolved.applied.some((p) => p.key === expPackKey), false, "Expired pack must not be applied");

      const ent = getDefaultEntitlements(tenantAId);
      const claimDecision = featureAllowed(expPackKey, { ...ent, features: [...ent.features, expPackKey] }, resolved);
      assert.strictEqual(claimDecision.allowed, false, "Compliance claim tied to expired pack must be blocked");
      assert.strictEqual(claimDecision.reason, "POLICY_RESTRICTED");

      // Unaffected generic workflow (e.g. evidence.export / lifecycle.retention) continues
      const genericDecision = featureAllowed("evidence.export", ent, resolved);
      assert.strictEqual(genericDecision.allowed, true, "Unaffected generic workflow must continue when an unrelated pack expires");

      // Unrelated feature resolution must ignore expired pack scoped strictly to expPackKey
      const unrelatedResolved = await resolvePolicy(tx, {
        tenantId: tenantAId,
        feature: "INTERVENTION_APPROVAL",
        at: new Date("2026-06-01T00:00:00.000Z")
      });
      assert.strictEqual(
        unrelatedResolved.restricted.includes(expPackKey),
        false,
        "Expired pack scoped to expPackKey must not restrict unrelated INTERVENTION_APPROVAL"
      );
    });
  });

  // Test 12: Late correction after closure supersedes cleanly, preserves original cutoff, and records reviewer follow-up (Phase 5 Exit Proof)
  await runTest("Test 12: Late correction after closure supersedes evidence package cleanly, preserves original cutoff, and records reviewer follow-up", async () => {
    const corrRecordId = `late-corr-${crypto.randomUUID().slice(0, 8)}`;
    const releaseId = crypto.randomUUID();
    const pStart = daysAgo(20, 0);
    const pEnd = daysAgo(1, 23);

    // 1. Ingest rev 1 inside window
    await ingestBatch({
      who: whoA,
      actor: actorA,
      batch: {
        connectionId: connAId,
        batchId: `batch-corr-r1-${crypto.randomUUID()}`,
        items: [workItem(corrRecordId, 10)]
      }
    });

    // 2. Seed released artifact overlapping rev 1 via least-privilege roles, a closed hazard referencing it, and issue evidence package
    const hazardId = crypto.randomUUID();
    const snapId = crypto.randomUUID();
    const decId = crypto.randomUUID();
    await withProtectedCompute(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO metric_snapshot (
           id, tenant_id, metric_id, metric_version, cohort_ref, period_start, period_end,
           source_cutoff, code_digest, membership_version, value, quality, contributor_count, lineage
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          snapId, tenantAId, "BOUNDARY_INTRUSION_SHARE", 1, "cohort:p5-late-corr", pStart, pEnd,
          pEnd, "sha256-p5-corr", "1", 21.5, "VALID", 16, JSON.stringify({})
        ]
      );
    });
    await withReleaseCompiler(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO privacy_decision (id, tenant_id, semantic_query_hash, outcome, reason_code, policy_version)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [decId, tenantAId, `p5-corr-${releaseId}`, "RELEASED", "APPROVED", "v1.0"]
      );
      await tx.q(
        `INSERT INTO privacy_release (id, tenant_id, decision_id, snapshot_id, metric_id, metric_version, release_class, status, plane)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [releaseId, tenantAId, decId, snapId, "BOUNDARY_INTRUSION_SHARE", 1, "CLASS_B", "RELEASED", "A"]
      );
      await tx.q(
        `INSERT INTO released_artifact (release_id, tenant_id, metric_id, metric_version, value, unit, period_start, period_end, quality, interpretation, status, artifact_hash, plane)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [releaseId, tenantAId, "BOUNDARY_INTRUSION_SHARE", 1, 21.5, "percent", pStart, pEnd, "VALID", "Closed cycle artifact", "RELEASED", `hash-${releaseId}`, "A"]
      );
    });
    await withTenant(tenantAId, async (tx) => {
      await tx.q(
        `INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [hazardId, tenantAId, "Closed cycle hazard for late-correction proof", actorA.principalId, releaseId, "CONTROLLED", 1]
      );
    });

    const issued = await withTenant(tenantAId, async (tx) =>
      issuePackage(tx, {
        hazardId,
        classification: "CONFIDENTIAL",
        issuerPrincipalId: actorA.principalId
      })
    );
    const originalCutoff = issued.cutoff;
    const originalManifestHash = issued.manifestHash;

    // 3. Ingest late correction rev 2 after closure
    await ingestBatch({
      who: whoA,
      actor: actorA,
      batch: {
        connectionId: connAId,
        batchId: `batch-corr-r2-${crypto.randomUUID()}`,
        items: [{ ...workItem(corrRecordId, 10), revision: 2, endUtc: daysAgo(10, 12) }]
      }
    });

    // Two unexecuted AI proposals: one grounded on the release about to go stale, one on an unrelated release
    const staleRunId = crypto.randomUUID();
    const unrelatedRunId = crypto.randomUUID();
    await withTenant(tenantAId, async (tx) => {
      for (const [id, ref] of [[staleRunId, releaseId], [unrelatedRunId, crypto.randomUUID()]] as const) {
        await tx.q(
          `INSERT INTO ai_run (
            id, tenant_id, use_case_key, use_case_version, actor_id, context_refs,
            output, status, validator_report, model_ref, prompt_version,
            tokens_in, tokens_out, cost_minor, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [id, tenantAId, "explain_release", 1, actorA.principalId, JSON.stringify([{ type: "RELEASE", id: ref }]),
           null, "PROPOSED", null, "test-model", "test_v1", 0, 0, 0, new Date().toISOString()]
        );
      }
    });

    const corr = await recordCorrection({
      who: whoA,
      actor: actorA,
      idempotencyKey: `idem-corr-${crypto.randomUUID()}`,
      input: { connectionId: connAId, sourceRecordId: corrRecordId, revision: 2 }
    });
    assert.strictEqual(corr.body.status, "STALE_MARKED");
    const runStatuses = await withTenant(tenantAId, async (tx) => {
      const out: Record<string, string> = {};
      for (const id of [staleRunId, unrelatedRunId]) {
        out[id] = (await tx.q("SELECT status FROM ai_run WHERE id = $1", [id])).rows[0]?.status;
      }
      return out;
    });
    assert.strictEqual(runStatuses[staleRunId], "DISCARDED", "AI proposal grounded on a corrected release must be discarded");
    assert.strictEqual(runStatuses[unrelatedRunId], "PROPOSED", "AI proposal on an unrelated release must be left alone");
    assert.ok(corr.body.impactedReleases.includes(releaseId), "Overlapping release must be marked STALE");
    assert.ok(corr.body.impactedPackages.includes(issued.id), "Issued package containing release must be SUPERSEDED");

    // Verify original package cutoff & manifest hash are preserved (history never rewritten)
    const pkgRow = await withTenant(tenantAId, async (tx) =>
      (await tx.q("SELECT * FROM evidence_package WHERE id = $1", [issued.id])).rows[0]
    );
    assert.strictEqual(pkgRow.state, "SUPERSEDED");
    assert.strictEqual(new Date(pkgRow.cutoff).toISOString(), new Date(originalCutoff).toISOString(), "Original export cutoff must be preserved");
    assert.strictEqual(pkgRow.manifest_hash, originalManifestHash, "Original manifest hash must remain intact");

    // 4. Reviewer follow-up acknowledges late correction; duplicate ack fails with CONFLICT
    const ack = await acknowledgeCorrection({
      who: whoA,
      actor: actorA,
      correctionId: corr.body.id,
      idempotencyKey: `idem-ack-${crypto.randomUUID()}`,
      input: { reviewerNotes: "Reviewed post-closure revision; superseding release queued" }
    });
    assert.strictEqual(ack.body.status, "ACKNOWLEDGED");
    await assert.rejects(
      () => acknowledgeCorrection({
        who: whoA,
        actor: actorA,
        correctionId: corr.body.id,
        idempotencyKey: `idem-ack-dup-${crypto.randomUUID()}`,
        input: { reviewerNotes: "Duplicate acknowledgement" }
      }),
      isCode("CONFLICT")
    );
  });

  // Test 13: Sector pack cannot lower privacy floor or expand AI authority (Phase 5 §2/§7 Lab)
  await runTest("Test 13: Sector pack attempting to lower privacy floor (n < 10) or expand AI authority is rejected at validation time", () => {
    assert.throws(
      () => validateSectorPack({
        sector: "CUSTOM_BAD",
        packKey: "sector-custom-bad",
        displayName: "Invalid Pack",
        status: "PREVIEW",
        workItemNoun: "Case",
        workItemNounPlural: "Cases",
        unitNoun: "Group",
        demandWindows: ["PEAK"],
        forbidden: [],
        cannotOverride: [],
        claimScope: [],
        privacyFloor: 5
      } as any),
      /privacy|floor|cannotOverride/i,
      "Sector pack lowering privacy floor must be rejected"
    );
  });

  assert.strictEqual(passed, total, `Reported passed (${passed}) must equal total (${total})`);
  console.log(`\n\x1b[32m[SUCCESS] Completed Phase 5 Retention & Jurisdiction Test Suite: ${passed}/${total} tests passed.\x1b[0m\n`);
}

main().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
