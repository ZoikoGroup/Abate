// backend/tools/test-plane-integrity.ts
// Outcomes and AI-change assessment (Plane B): a baseline is really a "before", an assessment only carries what
// exists and belongs to it, and no outcome claim speaks for assurance. Needs live PostgreSQL, because it checks
// database types and forces overlapping requests with a lock.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { Client } from "pg";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err?.message || err}`);
    failed++;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("\x1b[36m=== Abate Plane B Integrity Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { setFeatureFlag } = await import("../src/domains/performance/flags.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL. Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tenantA = GOLDEN_01.tenantA.id;
  const token = createDevToken({ tenantId: tenantA, subject: "auth0|user-tenant-a-risk-owner", role: "RISK_OWNER" });
  const seedRelease = "00000000-0000-4000-a003-000000000001";
  const run = crypto.randomUUID().slice(0, 8);

  for (const flag of ["outcomes_plane_b", "ai_change_assessment"]) {
    await withTenant(tenantA, (tx) => setFeatureFlag(tx, flag, true, "suite", tenantA));
  }

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${origin}/api/v2${path}`, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), Authorization: `Bearer ${token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }
  async function done(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await call(method, path, body, headers);
    assert.ok(res.status < 300, `${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  const baselineEnd = String((await done("GET", `/releases/${seedRelease}`)).periodEnd);
  const daysFromBaseline = (days: number) => new Date(Date.parse(baselineEnd) + days * 86_400_000).toISOString().slice(0, 10);

  const profile = (rolloutDate: string) => ({
    title: `Assistant rollout ${run}`, affectedRoles: ["analyst"], affectedTasks: ["drafting"], automationMode: "ASSIST",
    decisionRights: "Analyst decides", humanOverride: "Always", monitoringChanges: "None", throughputAssumptions: "Unchanged",
    rolloutDate, trainingSupport: "Guide"
  });
  async function assessment(rolloutDate = daysFromBaseline(30)) {
    const made = await done("POST", "/ai-changes", profile(rolloutDate));
    let version: number = made.assessment.version;
    const id: string = made.assessment.id;
    return {
      id,
      async advance(to: string, refs: Record<string, string[]> = {}) {
        const res = await call("POST", `/ai-changes/${id}/advance`, { to, ...refs }, { "If-Match": String(version) });
        if (res.status === 200) version = res.body.version;
        return res;
      }
    };
  }

  async function hazardWithControl(label: string) {
    const hazard = await done("POST", "/hazards", { title: `${label} ${run}`, originatingReleaseId: seedRelease });
    const cause = await done("POST", `/hazards/${hazard.id}/causes`, { statement: `Cause of ${label}` });
    await done("POST", `/hazards/${hazard.id}/causes/${cause.id}/review`, { status: "REVIEWED_ACCEPTED" });
    const control = await done("POST", "/controls", {
      hazardId: hazard.id, causeId: cause.id, scope: label, objective: label, dueDate: "2027-06-01",
      verificationPlan: { direction: "DECREASE", criteria: 10 }
    });
    await done("POST", `/controls/${control.id}/approve`, {}, { "if-match": "1" });
    return { hazardId: hazard.id as string, controlId: control.id as string };
  }

  // ---- What an assessment may carry ----

  await check("An impossible rollout date is refused", async () => {
    assert.strictEqual((await call("POST", "/ai-changes", profile("2026-02-30"))).status, 400);
  });

  await check("A malformed identifier is refused, not a server error", async () => {
    const a = await assessment();
    const results = {
      advance: (await a.advance("BASELINE", { hazardIds: ["abc"] })).status,
      assessment: (await call("GET", "/ai-changes/abc")).status,
      evaluation: (await call("GET", "/outcomes/evaluations/abc")).status,
      release: (await call("GET", "/outcomes/releases/abc")).status,
      evaluate: (await call("POST", "/outcomes/evaluations", {
        outcomeId: "WORKLOAD_SUSTAINABILITY", releaseId: "abc", permittedClaims: ["Observed change in rest intervals."]
      })).status
    };
    for (const [name, status] of Object.entries(results)) assert.ok(status >= 400 && status < 500, `${name} -> ${status}`);
  });

  await check("A reference that does not exist cannot be added, at any stage", async () => {
    const a = await assessment();
    const bogus = await a.advance("BASELINE", { hazardIds: [crypto.randomUUID()], controlIds: [crypto.randomUUID()] });
    assert.strictEqual(bogus.status, 404);
    assert.strictEqual((await a.advance("BASELINE")).status, 200, "the assessment can still move on");
  });

  await check("A result measured after the rollout is not accepted as the baseline", async () => {
    const a = await assessment(daysFromBaseline(-7));
    await a.advance("BASELINE");
    assert.strictEqual((await a.advance("DETECT", { baselineReleaseIds: [seedRelease] })).status, 409);
  });

  const own = await hazardWithControl("Assessed hazard");
  const other = await hazardWithControl("Unrelated hazard");

  await check("A control must answer one of the assessment's hazards", async () => {
    const a = await assessment();
    await a.advance("BASELINE");
    assert.strictEqual((await a.advance("DETECT", { baselineReleaseIds: [seedRelease] })).status, 200);
    assert.strictEqual((await a.advance("ATTRIBUTE", { hazardIds: [own.hazardId] })).status, 200);
    assert.strictEqual((await a.advance("CONTROL", { controlIds: [other.controlId] })).status, 409);
    assert.strictEqual((await a.advance("CONTROL", { controlIds: [own.controlId] })).status, 200);
  });

  await check("A control still being verified is not counted as verified", async () => {
    const a = await assessment();
    await a.advance("BASELINE", { hazardIds: [own.hazardId], controlIds: [own.controlId] });
    await withTenant(tenantA, (tx) => tx.q("UPDATE intervention SET state = 'VERIFYING' WHERE id = $1", [own.controlId]));
    const summary = (await done("GET", `/ai-changes/${a.id}`)).assuranceSummary;
    assert.deepStrictEqual([summary.verifiedControlsCount, summary.pendingControlsCount], [0, 1]);
  });

  // ---- What an outcome may claim and how it is approved ----

  const evaluate = (claim: string) =>
    call("POST", "/outcomes/evaluations", { outcomeId: "WORKLOAD_SUSTAINABILITY", releaseId: seedRelease, permittedClaims: [claim] });

  await check("A claim that speaks for assurance is refused", async () => {
    for (const claim of [
      "This proves the control worked.",
      "The hazard has been controlled.",
      "The hazard was eliminated by the rollout.",
      "The intervention is effective.",
      "The risk has been removed.",
      "No further action is needed on this hazard."
    ]) {
      assert.strictEqual((await evaluate(claim)).status, 400, claim);
    }
  });

  await check("A descriptive claim is still accepted", async () => {
    for (const claim of [
      "Observed 12% improvement in rest interval compliance.",
      "After-hours work fell while the hazard remains under review.",
      "Associated with fewer late handoffs; control effectiveness is not assessed here."
    ]) {
      assert.strictEqual((await evaluate(claim)).status, 201, claim);
    }
  });

  await check("Two approvals of one definition at once give one approval", async () => {
    const outcomeId = `SUITE_${run}`;
    await done("POST", "/outcomes/definitions", {
      outcomeId, family: "FRAGMENTATION", purpose: "p", prohibitedInterpretation: "Not individual", unit: "ratio",
      definition: { formula: "a/b" }, qualityRules: {}
    });
    const approve = () => call("POST", `/outcomes/definitions/${outcomeId}/approve`, {});
    const holder = new Client({ connectionString: cfg.databaseUrlMigrator });
    await holder.connect();
    let both!: Promise<Array<{ status: number }>>;
    try {
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE audit_event IN EXCLUSIVE MODE");
      both = Promise.all([approve(), approve()]);
      await sleep(1500);
      await holder.query("COMMIT");
    } finally {
      await holder.end();
    }
    assert.deepStrictEqual((await both).map((r) => r.status).sort(), [200, 409]);
  });

  await check("The AI assistant suggests hazards from a released baseline", async () => {
    const a = await assessment();
    const res = await call("POST", `/ai-changes/${a.id}/suggest-hazards`, { baselineReleaseId: seedRelease });
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  });

  // ---- Platform activation ----

  async function platformFlag(tenantId: string | null, enabled: boolean) {
    const login: any = await (await fetch(`${origin}/api/v2/auth/super-admin-token`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operator: "suite.admin", stepUp: true })
    })).json();
    return call("POST", "/admin/feature-flags",
      { tenantId, flag: "outcomes_plane_b", enabled, reason: "Suite probe" },
      { Authorization: `Bearer ${login.token}`, "x-csrf-token": login.csrfToken });
  }

  await check("A feature cannot be enabled for a tenant that does not exist", async () => {
    const res = await platformFlag(crypto.randomUUID(), true);
    assert.strictEqual(res.status, 404, JSON.stringify(res.body));
  });

  await check("A platform-wide flag request is refused clearly, because none can be stored", async () => {
    for (const enabled of [true, false]) {
      assert.strictEqual((await platformFlag(null, enabled)).status, 400, `enabled=${enabled}`);
    }
  });

  server.close();
  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Suite crashed:", err);
  process.exit(1);
});
