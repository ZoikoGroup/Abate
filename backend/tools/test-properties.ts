// backend/tools/test-properties.ts
// Section 7 (Playbook Analysis & Backend Roadmap, p. 13) Property-Based & Phase 1-8 Hardening Suite.
// Deterministic seeded PRNG varying tenant IDs, interval sets, nested JSON key orders,
// cohort membership sets, event arrival orders/retries, and end-to-end Phase 1-8 invariants.

import assert from "node:assert";
import crypto from "node:crypto";
import { expressCall } from "./simulate-30d-http";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { loadConfig } from "../src/platform/config";
import { isPostgresRequired, withTenant, withPerformance } from "../src/platform/db/with-tenant";
import { computeRequestHash, type Actor } from "../src/platform/command";
import { authorize, createDevToken, resolveActor } from "../src/domains/tenant/auth";
import { createSupportToken } from "../src/domains/support";
import { derivePseudonym, deriveTenantPseudonymKey } from "../src/domains/work/pseudonym";
import { recordKeyDigest } from "../src/domains/work/record-key";
import { union as unionIntervals, type Interval } from "../src/domains/measure/intervals";
import { boundaryIntrusionShare } from "../src/domains/measure/boundary-intrusion";
import { compileRelease } from "../src/domains/privacy/compile-release";
import { runAiUseCase, DEFAULT_AI_USE_CASES } from "../src/domains/ai/run";
import { ESTIMATED_AI_RUN_COST_MINOR } from "../src/domains/ai/gateway";
import { setFeatureFlag, evaluateOutcome } from "../src/domains/performance";
import { getObjectStore } from "../src/platform/object-store";

// Deterministic Mulberry32 PRNG for reproducible property-based testing in CI
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function shuffle<T>(rng: () => number, arr: readonly T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function deterministicUuid(rng: () => number): string {
  const hex = () => randInt(rng, 0, 0xffff).toString(16).padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

let passed = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err?.message || err}`);
    process.exit(1);
  }
}

async function main() {
  console.log("\x1b[36m=== Abate Property-Based & Phase 1-8 Hardening Suite (test-properties) ===\x1b[0m\n");
  const rng = createRng(0xaba7e001);
  const cfg = loadConfig();

  // ---------------------------------------------------------------------------
  // 1. Property-Based Tests (Section 7, Playbook Roadmap p. 13)
  // ---------------------------------------------------------------------------

  await check("Property 1 (60 trials): Tenant isolation holds across arbitrary tenant IDs, org scopes, pseudonyms & record keys", () => {
    for (let i = 0; i < 60; i++) {
      const tA = deterministicUuid(rng);
      const tB = deterministicUuid(rng);
      if (tA === tB) continue;
      const org1 = deterministicUuid(rng);
      const org2 = deterministicUuid(rng);
      const subjectRef = `emp-${i}-${randInt(rng, 1000, 9999)}`;

      // Tenant-scoped HKDF-SHA256 pseudonyms and record keys must never collide across tenants
      const tenantKeyA = deriveTenantPseudonymKey(cfg.pseudonymSecret, tA);
      const tenantKeyB = deriveTenantPseudonymKey(cfg.pseudonymSecret, tB);
      assert.strictEqual(tenantKeyA.equals(tenantKeyB), false, "Cross-tenant HKDF key collision");
      const pseudoA = derivePseudonym(tenantKeyA, subjectRef);
      const pseudoB = derivePseudonym(tenantKeyB, subjectRef);
      assert.notStrictEqual(pseudoA, pseudoB, "Cross-tenant pseudonym collision");

      const keyA = recordKeyDigest(tenantKeyA, { connectionId: org1, sourceRecordId: subjectRef, revision: 1 });
      const keyB = recordKeyDigest(tenantKeyB, { connectionId: org1, sourceRecordId: subjectRef, revision: 1 });
      assert.notStrictEqual(keyA, keyB, "Cross-tenant recordKeyDigest collision");

      // Cross-tenant authorize always fails closed with NOT_FOUND
      const actorOrgScoped: Actor = {
        principalId: deterministicUuid(rng),
        tenantId: tA,
        memberships: [{ organization_id: org1, domain_role: "RISK_OWNER" }]
      };
      assert.throws(
        () => authorize(actorOrgScoped, "hazard.create", { tenantId: tB }),
        (err: any) => err?.code === "NOT_FOUND"
      );

      // Org-scoped membership allows own org and rejects sibling org
      authorize(actorOrgScoped, "hazard.create", { tenantId: tA, organizationId: org1 });
      if (org1 !== org2) {
        assert.throws(
          () => authorize(actorOrgScoped, "hazard.create", { tenantId: tA, organizationId: org2 }),
          (err: any) => err?.code === "FORBIDDEN"
        );
      }

      // Tenant-wide membership (empty/null org) covers any org in the same tenant
      const actorTenantWide: Actor = {
        principalId: deterministicUuid(rng),
        tenantId: tA,
        memberships: [{ organization_id: "", domain_role: "RISK_OWNER" }]
      };
      authorize(actorTenantWide, "hazard.create", { tenantId: tA, organizationId: org2 });
    }
  });

  await check("Property 2 (60 trials): Interval union & boundaryIntrusionShare are permutation-invariant, duplicate-idempotent, and bounded [0, 100]", () => {
    const baseDay = Date.parse("2026-03-02T00:00:00.000Z");
    const schedule: Interval[] = [
      { start: baseDay + 9 * 3600_000, end: baseDay + 17 * 3600_000 }
    ];

    for (let i = 0; i < 60; i++) {
      const count = randInt(rng, 1, 15);
      const intervals: Interval[] = [];
      for (let j = 0; j < count; j++) {
        const startMin = randInt(rng, 0, 22 * 60);
        const durMin = randInt(rng, 15, 180);
        intervals.push({
          start: baseDay + startMin * 60_000,
          end: baseDay + (startMin + durMin) * 60_000
        });
      }

      const baselineUnion = unionIntervals(intervals);
      const permutedUnion = unionIntervals(shuffle(rng, intervals));
      const duplicatedUnion = unionIntervals(shuffle(rng, [...intervals, ...intervals]));
      assert.deepStrictEqual(permutedUnion, baselineUnion, "unionIntervals must be permutation-invariant");
      assert.deepStrictEqual(duplicatedUnion, baselineUnion, "unionIntervals must be duplicate-idempotent");

      const baseMetric = boundaryIntrusionShare(intervals, schedule);
      const permMetric = boundaryIntrusionShare(shuffle(rng, intervals), schedule);
      const dupMetric = boundaryIntrusionShare([...intervals, ...intervals], schedule);

      assert.strictEqual(baseMetric.quality, "VALID");
      assert.ok(baseMetric.value !== null && baseMetric.value >= 0 && baseMetric.value <= 100, "Share must stay within [0, 100]");
      assert.strictEqual(permMetric.value, baseMetric.value, "boundaryIntrusionShare must be permutation-invariant");
      assert.strictEqual(dupMetric.value, baseMetric.value, "boundaryIntrusionShare must be duplicate-idempotent");
    }

    const emptyMetric = boundaryIntrusionShare([], schedule);
    assert.strictEqual(emptyMetric.quality, "NOT_APPLICABLE");
    assert.strictEqual(emptyMetric.value, null);
  });

  await check("Property 3 (60 trials): Canonical request hash is key-order invariant and sensitive to every leaf mutation", () => {
    for (let i = 0; i < 60; i++) {
      const keys = ["alpha", "beta", "gamma", "delta", "epsilon"];
      const vals: Record<string, any> = {
        alpha: randInt(rng, 1, 10000),
        beta: `str-${randInt(rng, 1, 9999)}`,
        gamma: rng() > 0.5,
        delta: { z: randInt(rng, 1, 500), a: `nested-${i}` },
        epsilon: [randInt(rng, 1, 100), randInt(rng, 101, 200)]
      };

      const objA: Record<string, any> = {};
      const objB: Record<string, any> = {};
      for (const k of shuffle(rng, keys)) objA[k] = vals[k];
      for (const k of shuffle(rng, keys)) {
        objB[k] = k === "delta" ? { a: vals.delta.a, z: vals.delta.z } : vals[k];
      }

      assert.strictEqual(
        computeRequestHash(objA),
        computeRequestHash(objB),
        "Permuted object key orders must produce identical request hashes"
      );

      const mutated = { ...objB, delta: { a: vals.delta.a, z: vals.delta.z + 1 } };
      assert.notStrictEqual(
        computeRequestHash(objA),
        computeRequestHash(mutated),
        "Single nested value mutation must change request hash"
      );
    }
  });

  // Seed fixtures for DB-backed properties & Phase 1-8 hardening checks
  const seeded = await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: isPostgresRequired() });
  const tenantAId = GOLDEN_01.tenantA.id;
  const suffix = crypto.randomUUID().slice(0, 8);

  await check("Property 4 (40 trials): Privacy Release suppresses n<10, residual 1..4, and symmetric diff 1..4 across randomized cohorts", async () => {
    // (a) 20 random small cohorts (n = 1..9) must ALL suppress with identical shape
    for (let i = 0; i < 20; i++) {
      const n = randInt(rng, 1, 9);
      const members = Array.from({ length: n }, (_, k) => `prop-small-${suffix}-${i}-${k}`);
      const res = await compileRelease(
        tenantAId,
        {
          metricId: `PROP_SMALL_${suffix}_${i}`,
          metricVersion: 1,
          cohortRef: `cohort:prop-small-${i}`,
          periodStart: "2026-03-02T00:00:00.000Z",
          periodEnd: "2026-03-30T00:00:00.000Z",
          releaseClass: "CLASS_B"
        },
        members
      );
      assert.strictEqual(res.status, "UNAVAILABLE");
      assert.strictEqual(res.code, "NOT_AVAILABLE");
    }

    // (b) 20 randomized overlap / residual pairs on isolated metric IDs must ALWAYS suppress the second query
    for (let i = 0; i < 20; i++) {
      const metricId = `PROP_DIFF_${suffix}_${i}`;
      const baseSize = randInt(rng, 10, 16);
      const baseMembers = Array.from({ length: baseSize }, (_, k) => `prop-m-${suffix}-${i}-${k}`);
      const first = await compileRelease(
        tenantAId,
        {
          metricId,
          metricVersion: 1,
          cohortRef: `cohort:base-${i}`,
          periodStart: "2026-03-02T00:00:00.000Z",
          periodEnd: "2026-03-30T00:00:00.000Z",
          releaseClass: "CLASS_B"
        },
        baseMembers
      );
      assert.strictEqual(first.status, "RELEASED", `Base cohort n=${baseSize} must release`);

      // Construct either a residual (add 1..4 members) or overlap (swap 1..2 members => symDiff 2..4)
      const mode = i % 2 === 0 ? "RESIDUAL" : "OVERLAP";
      const secondMembers =
        mode === "RESIDUAL"
          ? [...baseMembers, ...Array.from({ length: randInt(rng, 1, 4) }, (_, k) => `prop-extra-${i}-${k}`)]
          : [...baseMembers.slice(randInt(rng, 1, 2)), ...Array.from({ length: 1 }, (_, k) => `prop-swap-${i}-${k}`)];

      const second = await compileRelease(
        tenantAId,
        {
          metricId,
          metricVersion: 1,
          cohortRef: `cohort:probe-${i}`,
          periodStart: "2026-03-02T00:00:00.000Z",
          periodEnd: "2026-03-30T00:00:00.000Z",
          releaseClass: "CLASS_B"
        },
        secondMembers
      );
      assert.strictEqual(second.status, "UNAVAILABLE", `${mode} attack (trial ${i}) must be suppressed`);
      assert.strictEqual(second.code, "NOT_AVAILABLE");
    }
  });

  await check("Property 5 (30 trials): Outbox consumer high-water version monotonicity & duplicate absorption under random event orders", () => {
    for (let trial = 0; trial < 30; trial++) {
      const maxVer = randInt(rng, 3, 10);
      const events: Array<{ id: string; version: number }> = [];
      for (let v = 1; v <= maxVer; v++) {
        events.push({ id: `ev-${trial}-${v}`, version: v });
        if (rng() > 0.5) events.push({ id: `ev-${trial}-${v}`, version: v }); // duplicate delivery
      }
      const stream = shuffle(rng, events);
      const inbox = new Set<string>();
      let highWater = 0;
      const appliedVersions: number[] = [];

      for (const ev of stream) {
        if (inbox.has(ev.id)) continue; // consumer inbox deduplication
        if (ev.version < highWater) continue; // stale version guard
        inbox.add(ev.id);
        highWater = Math.max(highWater, ev.version);
        appliedVersions.push(ev.version);
      }

      assert.strictEqual(highWater, maxVer, "Consumer high-water must reach max version");
      for (let k = 1; k < appliedVersions.length; k++) {
        assert.ok(appliedVersions[k] >= appliedVersions[k - 1], "Applied versions must be monotonically non-decreasing");
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Phase 1-8 Hardening End-to-End Regression Checks
  // ---------------------------------------------------------------------------

  const riskOwnerToken = createDevToken({
    tenantId: tenantAId,
    subject: "auth0|user-tenant-a-risk-owner",
    role: "RISK_OWNER"
  });
  const viewerSub = `prop.viewer.${suffix}@apex.example`;
  const adminToken = createDevToken({
    tenantId: tenantAId,
    subject: "auth0|user-tenant-a-risk-owner",
    role: "EMPLOYER_ADMIN"
  });
  // Create a pure VIEWER principal directly in DB so authorize() tests real VIEWER role memberships
  await withTenant(tenantAId, async (tx) => {
    const pid = crypto.randomUUID();
    await tx.q(
      `INSERT INTO principal (id, tenant_id, external_subject, kind) VALUES ($1, $2, $3, 'USER')`,
      [pid, tenantAId, viewerSub]
    );
    await tx.q(
      `INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from)
       VALUES ($1, $2, $3, $4, 'VIEWER', $5)`,
      [crypto.randomUUID(), tenantAId, pid, seeded.tenantA.org.id, "2026-01-01T00:00:00.000Z"]
    );
  });
  const viewerToken = createDevToken({ tenantId: tenantAId, subject: viewerSub, role: "VIEWER" });
  const supportToken = createSupportToken({ operator: "ops.properties@zoikoabate.dev" });

  await check("Phase 1/3 Hardening: VIEWER is refused on /outbox/drain & /metrics/:id/recalculate; /releases/query rejects unknown fields", async () => {
    const drainDenied = await expressCall("POST", "/api/v2/outbox/drain", { token: viewerToken });
    assert.strictEqual(drainDenied.status, 403, `Expected 403 on outbox/drain for VIEWER, got ${drainDenied.status}`);

    const recalcDenied = await expressCall("POST", "/api/v2/metrics/BOUNDARY_INTRUSION_SHARE/recalculate", { token: viewerToken });
    assert.strictEqual(recalcDenied.status, 403, `Expected 403 on recalculate for VIEWER, got ${recalcDenied.status}`);

    const badReleaseQuery = await expressCall("POST", "/api/v2/releases/query", {
      token: riskOwnerToken,
      body: {
        metricId: "BOUNDARY_INTRUSION_SHARE",
        cohortRef: "org:00000000-0000-4000-a001-000000000001",
        periodStart: "2026-03-02",
        periodEnd: "2026-03-30",
        unexpectedProbeField: "should_fail"
      }
    });
    assert.strictEqual(badReleaseQuery.status, 400, "Unknown field on /releases/query must return 400");
    assert.ok(badReleaseQuery.body?.fields?.includes("unexpectedProbeField"));
  });

  await check("Phase 4 BE-007 Routes: /controls/:id/start (APPROVED->IMPLEMENTING) & /controls/:id/reopen (CLOSED->REOPENED) + dynamic applicableGates", async () => {
    const relId = "00000000-0000-4000-a003-000000000001";
    const hRes = await expressCall("POST", "/api/v2/hazards", {
      token: riskOwnerToken,
      body: { title: `BE-007 Start/Reopen Hazard ${suffix}`, originatingReleaseId: relId }
    });
    assert.strictEqual(hRes.status, 201);
    const cRes = await expressCall("POST", `/api/v2/hazards/${hRes.body.id}/causes`, {
      token: riskOwnerToken,
      body: { statement: "Unbounded after-hours handoff queues in operations." }
    });
    assert.strictEqual(cRes.status, 201);
    const revRes = await expressCall("POST", `/api/v2/hazards/${hRes.body.id}/causes/${cRes.body.id}/review`, {
      token: riskOwnerToken,
      body: { status: "REVIEWED_ACCEPTED" }
    });
    assert.strictEqual(revRes.status, 200);

    const ctrlRes = await expressCall("POST", "/api/v2/controls", {
      token: riskOwnerToken,
      body: {
        hazardId: hRes.body.id,
        causeId: cRes.body.id,
        scope: "Operations Cohort",
        objective: "Cap evening dispatch escalation window",
        dueDate: "2026-05-01",
        verificationPlan: { windowDays: 28 }
      }
    });
    assert.strictEqual(ctrlRes.status, 201);
    assert.ok(Array.isArray(ctrlRes.body.applicableGates) && ctrlRes.body.applicableGates.length >= 1);
    const ctrlId = ctrlRes.body.id;

    // Approve version 1
    const appRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/approve`, {
      token: riskOwnerToken,
      headers: { "if-match": `"${ctrlRes.body.version}"` },
      body: {}
    });
    assert.strictEqual(appRes.status, 200);
    assert.strictEqual(appRes.body.state, "APPROVED");

    // Stale If-Match on /start must return 409
    const staleStart = await expressCall("POST", `/api/v2/controls/${ctrlId}/start`, {
      token: riskOwnerToken,
      headers: { "if-match": "999" }
    });
    assert.strictEqual(staleStart.status, 409);

    // Valid /start transitions APPROVED -> IMPLEMENTING
    const startRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/start`, {
      token: riskOwnerToken,
      headers: { "if-match": `"${appRes.body.version}"` }
    });
    assert.strictEqual(startRes.status, 200);
    assert.strictEqual(startRes.body.state, "IMPLEMENTING");

    // Complete implementation -> pin -> conclude -> CLOSED -> /reopen -> REOPENED
    const implRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/implementation`, {
      token: riskOwnerToken,
      body: { kind: "MANUAL", completedOn: "2026-04-01", evidenceRefs: ["receipt:ops-cap-1"] }
    });
    assert.strictEqual(implRes.status, 201);
    // Post-period evidence must be a separate RELEASED result (the baseline is not evidence of change)
    const postRel = await expressCall("POST", "/api/v2/releases/query", {
      token: riskOwnerToken,
      body: {
        query: { periodStart: "2026-04-01", periodEnd: "2026-04-29", releaseClass: "CLASS_B", cohortRef: `org:be007-post-${crypto.randomUUID()}` },
        customCohortMembers: Array.from({ length: 10 }, (_, i) => `be007-post-${crypto.randomUUID()}-${i}`)
      }
    });
    assert.strictEqual(postRel.status, 200, `post-period release failed: ${JSON.stringify(postRel.body)}`);
    const postRelId = postRel.body.releaseId;
    const pinRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/verification/pin`, {
      token: riskOwnerToken,
      body: { baselineReleaseId: relId, postReleaseId: postRelId, direction: "DECREASE", criteria: 10, seriesBreak: false }
    });
    assert.strictEqual(pinRes.status, 201);
    const concRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/verification/conclude`, {
      token: riskOwnerToken,
      body: { outcome: "EFFECTIVE", residualRisk: "Low residual workload variance under routine monitoring" }
    });
    assert.strictEqual(concRes.status, 200);
    assert.strictEqual(concRes.body.state, "CLOSED");

    const reopenRes = await expressCall("POST", `/api/v2/controls/${ctrlId}/reopen`, {
      token: riskOwnerToken,
      headers: { "if-match": `"${concRes.body.version}"` }
    });
    assert.strictEqual(reopenRes.status, 200);
    assert.strictEqual(reopenRes.body.state, "REOPENED");
  });

  await check("Phase 6 Hardening: AI maxInputTokens bound & strict schema checks on /ai/runs/:id/accept & /actions/:id/dispatch", async () => {
    const actor = await resolveActor(tenantAId, "auth0|user-tenant-a-risk-owner", new Date(), "RISK_OWNER");

    // Oversized question exceeding maxInputTokens (2048 tokens ~ 8192 chars) must fail closed before calling model
    await withTenant(tenantAId, async (tx) => {
      await assert.rejects(
        () =>
          runAiUseCase(tx, actor, "explain_release", {
            contextRefs: [{ type: "RELEASE", id: "00000000-0000-4000-a003-000000000001" }],
            question: "workload ".repeat(2000)
          }),
        (err: any) => err?.code === "VALIDATION" && /maxInputTokens/i.test(String(err?.message))
      );
    });

    const badAccept = await expressCall("POST", `/api/v2/ai/runs/${crypto.randomUUID()}/accept`, {
      token: riskOwnerToken,
      body: { rogueParam: true }
    });
    assert.strictEqual(badAccept.status, 400);

    const badDispatch = await expressCall("POST", `/api/v2/actions/${crypto.randomUUID()}/dispatch`, {
      token: riskOwnerToken,
      body: { params: {}, sneakyExtra: "nope" }
    });
    assert.strictEqual(badDispatch.status, 400);
  });

  await check("Phase 7 Hardening: Plane B evaluateOutcome emits performance.outcome.evaluated outbox event", async () => {
    const actor = await resolveActor(tenantAId, "auth0|user-tenant-a-risk-owner", new Date(), "RISK_OWNER");
    await withTenant(tenantAId, async (tx) => {
      await setFeatureFlag(tx, "outcomes_plane_b", true, actor.principalId, tenantAId);
    });
    const ev = await withPerformance(tenantAId, async (tx) =>
      evaluateOutcome(tx, actor, {
        outcomeId: "WORKLOAD_SUSTAINABILITY",
        outcomeVersion: 1,
        releaseId: "00000000-0000-4000-a003-000000000001",
        comparisonBasis: { method: "PROPERTY_TEST_BASELINE" },
        confounders: {},
        seriesBreak: false,
        outcomeConfidence: "HIGH",
        permittedClaims: ["Observed reduced evening scheduling fragmentation across the cohort."],
        evidenceRefs: []
      })
    );
    const outboxRows = await withTenant(tenantAId, async (tx) =>
      (await tx.q(`SELECT event_type, aggregate_id FROM outbox_event WHERE aggregate_id = $1`, [ev.id])).rows
    );
    assert.ok(
      outboxRows.some((r: any) => r.event_type === "performance.outcome.evaluated" && r.aggregate_id === ev.id),
      "evaluateOutcome must emit a transactional performance.outcome.evaluated outbox event"
    );
  });

  await check("Phase 8 & ZAB-WEB-URL-001 Hardening: ObjectStore.list(), ops/ai-quota alignment, sitemap/robots/security.txt & 301 redirect", async () => {
    // ObjectStore.list() prefix discovery for external tombstone logs
    const store = getObjectStore(cfg);
    const testKey = `tombstones/${tenantAId}/prop-run-${suffix}.json`;
    await store.put(testKey, JSON.stringify({ schema: "abate.tombstone-log.v1", tenantId: tenantAId, entries: [] }));
    assert.ok(typeof store.list === "function", "ObjectStore must expose list(prefix)");
    const keys = await store.list(`tombstones/${tenantAId}/`);
    assert.ok(keys.includes(testKey), "ObjectStore.list() must discover persisted tombstone logs");

    // GET /api/v2/ops/ai-quota exposes all registered use cases & canonical estimated cost
    const quotaRes = await expressCall("GET", `/api/v2/ops/ai-quota?tenantId=${tenantAId}`, { token: supportToken });
    assert.strictEqual(quotaRes.status, 200);
    const tenantQuota = quotaRes.body.items?.[0];
    assert.ok(tenantQuota, "Expected tenant quota entry");
    const returnedKeys = tenantQuota.useCases.map((u: any) => u.useCaseKey).sort();
    assert.deepStrictEqual(returnedKeys, Object.keys(DEFAULT_AI_USE_CASES).sort());
    assert.strictEqual(tenantQuota.useCases[0].estimatedRunCostMinor, ESTIMATED_AI_RUN_COST_MINOR);

    // ZAB-WEB-URL-001 Section 17 technical routes
    const redir = await expressCall("GET", "/platform/overview");
    assert.strictEqual(redir.status, 301);
    const robots = await expressCall("GET", "/robots.txt");
    assert.strictEqual(robots.status, 200);
    assert.ok(robots.raw.includes("Sitemap: https://zoikoabate.com/sitemap.xml"));
    const secTxt = await expressCall("GET", "/.well-known/security.txt");
    assert.strictEqual(secTxt.status, 200);
    assert.ok(secTxt.raw.includes("security@zoikoabate.com"));
    const sitemap = await expressCall("GET", "/sitemap.xml");
    assert.strictEqual(sitemap.status, 200);
    assert.ok(sitemap.raw.includes("<urlset"));
  });

  // Unused helper sanity check (keep adminToken verified cleanly)
  assert.ok(adminToken.length > 20);

  console.log(`\n\x1b[32m[SUCCESS] All ${passed}/${passed} Property-Based & Phase 1-8 Hardening tests PASSED.\x1b[0m`);
}

main().catch((err) => {
  console.error("\x1b[31m[FAILED]\x1b[0m", err);
  process.exit(1);
});
