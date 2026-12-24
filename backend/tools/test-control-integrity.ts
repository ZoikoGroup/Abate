// backend/tools/test-control-integrity.ts
// What a control may claim: approvals survive edits that change nothing, "effective" rests on this cohort's
// results after the change, and the evidence package verifies. Needs live PostgreSQL: the in-memory database
// keeps dates as strings, which hid several of these.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { verifyEvidenceBundle } from "./verify-evidence";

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

async function main() {
  console.log("\x1b[36m=== Abate Control Integrity Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant, withReleaseCompiler } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL. Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;
  const tenantA = GOLDEN_01.tenantA.id;
  const subject = "auth0|user-tenant-a-risk-owner";
  const token = createDevToken({ tenantId: tenantA, subject, role: "RISK_OWNER" });
  const seedRelease = "00000000-0000-4000-a003-000000000001";
  const run = crypto.randomUUID().slice(0, 8);

  async function call(method: string, path: string, body?: unknown, ifMatch?: number, as = token) {
    const res = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
        Authorization: `Bearer ${as}`,
        ...(ifMatch !== undefined && { "If-Match": String(ifMatch) })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }
  async function done(method: string, path: string, body?: unknown, ifMatch?: number) {
    const res = await call(method, path, body, ifMatch);
    assert.ok(res.status < 300, `${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  const contracts = await done("GET", "/source-contracts");
  const contractId = contracts.find((c: any) => c.source === "ZoikoTime" && c.status === "ACTIVE").id;
  const connectionId = (await done("POST", "/connections", { source: "ZoikoTime", contractId })).id;
  const adminToken = createDevToken({ tenantId: tenantA, subject, role: "EMPLOYER_ADMIN" });

  // A real released result: ten people of one cohort working 09:00 to `until` on one day of a month
  async function release(cohort: string, month: string, until: string): Promise<string> {
    const people = Array.from({ length: 10 }, (_, i) => `${cohort}-${run}-${i}`);
    const date = `2025-${month}-04`;
    const loaded = await call("POST", "/connectors/zoikotime/batches", {
      connectionId,
      batchId: crypto.randomUUID(),
      items: people.map((p) => ({
        recordId: `${p}-${date}`, revision: 1, subjectRef: p, kind: "WORK", workTz: "UTC",
        startUtc: `${date}T09:00:00Z`, endUtc: `${date}T${until}:00Z`
      }))
    }, undefined, adminToken);
    assert.strictEqual(loaded.body.accepted, people.length, `load failed: ${loaded.status}`);
    const result = await call("POST", "/releases/query", {
      query: { metricId: "BOUNDARY_INTRUSION_SHARE", cohortRef: `org:${cohort}-${run}`, periodStart: `2025-${month}-01`, periodEnd: month === "02" ? "2025-03-01" : `2025-${month}-29` },
      customCohortMembers: people
    }, undefined, adminToken);
    assert.strictEqual(result.body.status, "RELEASED", `release ${cohort} ${month}: ${JSON.stringify(result.body)}`);
    return result.body.releaseId;
  }

  // Implemented 2025-07-01: May is "before", September is "after"
  const before = await release("team", "05", "22:00");
  const after = await release("team", "09", "18:00");
  const tooEarly = await release("team", "02", "17:00");
  const otherTeam = await release("other", "09", "17:00");
  const flat = [await release("flat", "05", "19:00"), await release("flat", "09", "19:00")];
  const worse = [await release("worse", "05", "17:00"), await release("worse", "09", "19:00")];

  async function hazardWithCause() {
    const hazardId = (await done("POST", "/hazards", { title: `After-hours load ${run}`, originatingReleaseId: seedRelease })).id;
    const causeId = (await done("POST", `/hazards/${hazardId}/causes`, { statement: "Deadlines land after close of business" })).id;
    await done("POST", `/hazards/${hazardId}/causes/${causeId}/review`, { status: "REVIEWED_ACCEPTED" });
    return { hazardId, causeId };
  }
  const main_ = await hazardWithCause();
  const control = (on = main_, dueDate = "2026-06-30") =>
    done("POST", "/controls", { ...on, scope: "Litigation team", objective: "Reduce late handoffs", dueDate, verificationPlan: { direction: "DECREASE" } });
  const receipt = { kind: "MANUAL", completedOn: "2025-07-01", evidenceRefs: ["receipt://rota"] };
  async function implemented(on = main_): Promise<string> {
    const c = await control(on);
    await done("POST", `/controls/${c.id}/approve`, undefined, c.version);
    await done("POST", `/controls/${c.id}/implementation`, receipt);
    return c.id;
  }
  const pin = (id: string, body: object = {}) => call("POST", `/controls/${id}/verification/pin`, { baselineReleaseId: before, ...body });
  const conclude = (id: string, outcome: string, body: object = {}) =>
    call("POST", `/controls/${id}/verification/conclude`, { outcome, residualRisk: "Residual noted", ...body });

  await check("An edit that changes nothing keeps the approval, and the due date reads back as given", async () => {
    const c = await control(main_, "2026-03-31");
    assert.strictEqual(c.dueDate, "2026-03-31");
    const approved = await done("POST", `/controls/${c.id}/approve`, undefined, c.version);
    const edited = await done("PATCH", `/controls/${c.id}`, {}, approved.version);
    assert.deepStrictEqual([edited.state, edited.version], ["APPROVED", approved.version]);
  });

  await check("An overdue control raises its notification", async () => {
    const c = await control(main_, "2025-01-01");
    await done("GET", "/controls?limit=500");
    for (let i = 0; i < 30; i++) {
      const found = await withTenant(tenantA, (tx) => tx.q("SELECT 1 FROM notification WHERE event_type = 'CONTROL_OVERDUE' AND resource_id = $1", [c.id]));
      if (found.rowCount) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail("no overdue notification");
  });

  await check("Impossible and future completion dates are refused", async () => {
    const res = await call("POST", "/controls", { ...main_, scope: "abc", objective: "abc", dueDate: "2026-02-30", verificationPlan: {} });
    assert.strictEqual(res.status, 400);
    const c = await control();
    await done("POST", `/controls/${c.id}/approve`, undefined, c.version);
    assert.strictEqual((await call("POST", `/controls/${c.id}/implementation`, { ...receipt, completedOn: "2099-01-01" })).status, 400);
  });

  await check("Verification needs this cohort's results from after the implementation", async () => {
    const id = await implemented();
    assert.strictEqual((await pin(id, { adjacentReleaseIds: [crypto.randomUUID()] })).status, 400, "unknown adjacent release");
    assert.strictEqual((await pin(id, { baselineReleaseId: after })).status, 400, "baseline from after the change");
    assert.strictEqual((await pin(id)).status, 201);
    assert.strictEqual((await conclude(id, "EFFECTIVE", { postReleaseId: otherTeam })).status, 400, "another cohort");
    assert.strictEqual((await conclude(id, "EFFECTIVE", { postReleaseId: tooEarly })).status, 400, "before the change");
    assert.strictEqual((await conclude(id, "EFFECTIVE", { postReleaseId: after })).status, 200);
  });

  await check("A pinned post-period release cannot be swapped at conclusion", async () => {
    const id = await implemented();
    assert.strictEqual((await pin(id, { postReleaseId: after })).status, 201);
    assert.strictEqual((await conclude(id, "EFFECTIVE", { postReleaseId: otherTeam })).status, 409);
  });

  await check("A pinned result that goes stale can be replaced, and never blocks an inconclusive close", async () => {
    const stale = await release("team", "10", "18:00");
    const pinnedTo = async () => {
      const id = await implemented();
      assert.strictEqual((await pin(id, { postReleaseId: stale })).status, 201);
      return id;
    };
    const replaced = await pinnedTo();
    const inconclusive = await pinnedTo();
    await withReleaseCompiler(tenantA, (tx) => tx.q("UPDATE privacy_release SET status = 'STALE' WHERE id = $1", [stale]));
    assert.strictEqual((await conclude(replaced, "EFFECTIVE")).status, 400, "the stale result itself");
    assert.strictEqual((await conclude(replaced, "EFFECTIVE", { postReleaseId: after })).status, 200);
    assert.strictEqual((await conclude(inconclusive, "INCONCLUSIVE")).status, 200);
  });

  await check("Transfer of risk is measured as each adjacent cohort's change", async () => {
    const effective = async (adjacent: string[], post?: string) => {
      const id = await implemented();
      assert.strictEqual((await pin(id, { postReleaseId: after, adjacentReleaseIds: adjacent })).status, 201);
      return (await conclude(id, "EFFECTIVE", post ? { adjacentPostReleaseIds: [post] } : {})).status;
    };
    assert.strictEqual(await effective([flat[0]], flat[1]), 200, "a cohort that did not change");
    assert.strictEqual(await effective([worse[0]], worse[1]), 409, "a cohort that got worse");
    assert.strictEqual(await effective([flat[0]]), 409, "a cohort with no result afterwards");
  });

  await check("Verified closure needs an effective control, reopening withdraws it, and it can be approved again", async () => {
    const on = await hazardWithCause();
    const c = await control(on);
    const cycle = async (version: number, outcome: string) => {
      await done("POST", `/controls/${c.id}/approve`, undefined, version);
      await done("POST", `/controls/${c.id}/implementation`, receipt);
      assert.strictEqual((await pin(c.id)).status, 201);
      assert.strictEqual((await conclude(c.id, outcome, { postReleaseId: after })).status, 200);
    };
    const close = (disposition = "VERIFIED_CLOSURE") => call("POST", `/hazards/${on.hazardId}/disposition`, {
      disposition, rationale: "Result verified", residualRisk: "low", reviewDate: "2027-01-01"
    });
    await cycle(c.version, "NOT_EFFECTIVE");
    assert.strictEqual((await close()).status, 409);
    assert.strictEqual((await close("CONTROLLED")).status, 409, "a control that failed does not control the hazard");
    const reopened = await done("POST", `/controls/${c.id}/reopen`);
    assert.ok(reopened.allowedActions.includes("approve"));
    await cycle(reopened.version, "EFFECTIVE");
    assert.strictEqual((await close()).status, 200);
    await done("POST", `/controls/${c.id}/reopen`);
    assert.strictEqual((await done("GET", `/hazards/${on.hazardId}`)).hazard.disposition, "OPEN");
  });

  await check("The evidence package verifies, holds the compared releases, and the export is audited", async () => {
    const pkg = await done("POST", `/hazards/${main_.hazardId}/evidence-package`);
    const verdict = verifyEvidenceBundle(pkg);
    assert.ok(verdict.valid, verdict.errors.slice(0, 3).join("; "));
    const releases = pkg.manifest.items.filter((i: any) => i.type === "released_artifact").map((i: any) => i.id);
    for (const id of [seedRelease, before, after, flat[1]]) assert.ok(releases.includes(id), `release ${id} missing`);
    const audit = await withTenant(tenantA, (tx) => tx.q("SELECT 1 FROM audit_event WHERE command = 'evidence.export' AND resource_id = $1", [main_.hazardId]));
    assert.ok(audit.rowCount, "export not audited");
  });

  await check("Hazards and controls need a read role", async () => {
    const id = crypto.randomUUID();
    const sub = `control-suite|${id}`;
    await withTenant(tenantA, async (tx) => {
      const org = (await tx.q("SELECT id FROM organization LIMIT 1")).rows[0].id;
      await tx.q("INSERT INTO principal (id, tenant_id, external_subject, kind) SELECT $1, $2, $3, kind FROM principal LIMIT 1", [id, tenantA, sub]);
      await tx.q(
        "INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from) VALUES ($1, $2, $3, $4, 'INGESTION_OPERATOR', '2020-01-01')",
        [crypto.randomUUID(), tenantA, id, org]
      );
    });
    const operator = createDevToken({ tenantId: tenantA, subject: sub, role: "INGESTION_OPERATOR" });
    for (const path of ["/hazards", `/hazards/${main_.hazardId}`, "/controls"]) {
      assert.strictEqual((await call("GET", path, undefined, undefined, operator)).status, 403, path);
    }
  });

  server.close();
  console.log(`\n${failed === 0 ? "\x1b[32mPASSED" : "\x1b[31mFAILED"}: ${passed} passed, ${failed} failed\x1b[0m`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
