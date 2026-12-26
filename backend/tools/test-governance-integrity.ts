// backend/tools/test-governance-integrity.ts
// Retention, legal holds, corrections and evidence: a hold or a purge never reports more than happened,
// and evidence can be checked by whoever receives it. Needs live PostgreSQL, because it forces overlapping
// requests with database locks.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { Client } from "pg";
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("\x1b[36m=== Abate Governance Integrity Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant } = await import("../src/platform/db/with-tenant.js");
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
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tenantA = GOLDEN_01.tenantA.id;
  const subject = "auth0|user-tenant-a-risk-owner";
  const token = createDevToken({ tenantId: tenantA, subject, role: "RISK_OWNER" });
  const admin = createDevToken({ tenantId: tenantA, subject, role: "EMPLOYER_ADMIN" });
  const seedRelease = "00000000-0000-4000-a003-000000000001";
  const run = crypto.randomUUID().slice(0, 8);

  async function call(method: string, path: string, body?: unknown, as = token, headers: Record<string, string> = {}) {
    const res = await fetch(`${origin}/api/v2${path}`, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), Authorization: `Bearer ${as}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }
  async function done(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await call(method, path, body, token, headers);
    assert.ok(res.status < 300, `${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  // A member of tenant A holding exactly one role
  async function person(role: string): Promise<string> {
    const id = crypto.randomUUID();
    const sub = `governance-suite|${id}`;
    await withTenant(tenantA, async (tx) => {
      const org = (await tx.q("SELECT id FROM organization LIMIT 1")).rows[0].id;
      await tx.q("INSERT INTO principal (id, tenant_id, external_subject, kind) SELECT $1, $2, $3, kind FROM principal LIMIT 1", [id, tenantA, sub]);
      await tx.q(
        "INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from) VALUES ($1, $2, $3, $4, $5, '2020-01-01')",
        [crypto.randomUUID(), tenantA, id, org, role]
      );
    });
    return createDevToken({ tenantId: tenantA, subject: sub, role });
  }

  // Holds a table from a second session, so the requests started inside `during` are provably in flight together
  async function whileLocked(table: string, during: () => Promise<void>) {
    const holder = new Client({ connectionString: cfg.databaseUrlMigrator });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(`LOCK TABLE ${table} IN EXCLUSIVE MODE`);
      await during();
      await holder.query("COMMIT");
    } finally {
      await holder.end();
    }
  }

  const contracts = await done("GET", "/source-contracts");
  const contractId = contracts.find((c: any) => c.source === "ZoikoTime" && c.status === "ACTIVE").id;
  const connectionId = (await done("POST", "/connections", { source: "ZoikoTime", contractId })).id;

  async function load(recordId: string, subjectRef: string, date: string, until = "17:00", revision = 1) {
    const res = await call("POST", "/connectors/zoikotime/batches", {
      connectionId,
      batchId: crypto.randomUUID(),
      items: [{ recordId, revision, subjectRef, kind: "WORK", workTz: "UTC", startUtc: `${date}T09:00:00Z`, endUtc: `${date}T${until}:00Z` }]
    }, admin);
    assert.strictEqual(res.body.accepted, 1, `load failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const factCount = async (subjectPrefix: string) =>
    Number((await withTenant(tenantA, (tx) => tx.q("SELECT count(*) AS n FROM work_fact_revision WHERE source_record_id LIKE $1", [`${subjectPrefix}%`]))).rows[0].n);
  // Five facts from early 2024, older than the longest retention period the seeded jurisdiction pack allows
  async function oldFacts(label: string) {
    for (let i = 1; i <= 5; i++) await load(`${run}-${label}-${i}`, `${run}-${label}-${i}`, "2024-01-09");
    return `${run}-${label}-`;
  }
  const retentionDays = 730;
  const setClass = (days: number) => call("POST", "/retention/classes", { dataCategory: "WORK_FACT", retentionDays: days, basis: "Suite retention basis" });
  const purge = () => call("POST", "/retention/runs", { dataCategory: "WORK_FACT" });
  const hold = (extra: object = {}) => call("POST", "/legal-holds", { dataCategory: "WORK_FACT", caseRef: "CASE-7", reason: "Litigation pending", ...extra });
  async function releaseHolds() {
    const state = await done("GET", "/retention");
    for (const h of state.holds.filter((x: any) => !x.released_at)) await done("POST", `/legal-holds/${h.id}/release`, { releaseReason: "Suite finished with it" });
  }
  await releaseHolds();
  assert.strictEqual((await setClass(retentionDays)).status, 200);

  // A hold that answers while a deletion is still running would claim to protect data about to disappear
  async function holdDuring(deletion: () => Promise<{ status: number; body: any }>) {
    let answeredEarly = false;
    let held!: ReturnType<typeof hold>;
    let deleting!: ReturnType<typeof deletion>;
    await whileLocked("retention_run, rights_request", async () => {
      deleting = deletion();
      await sleep(1000);
      held = hold();
      answeredEarly = await Promise.race([held.then(() => true), sleep(1200).then(() => false)]);
    });
    const results = await Promise.all([deleting, held]);
    await releaseHolds();
    assert.deepStrictEqual(results.map((r) => r.status), [200, 200]);
    assert.strictEqual(answeredEarly, false, "the hold was confirmed while the deletion was still in progress");
  }

  await check("A legal hold waits for a retention run that is already deleting", async () => {
    await oldFacts("hold-run");
    await holdDuring(purge);
  });

  await check("A legal hold waits for an erasure that is already deleting", async () => {
    await load(`${run}-hold-erase`, `${run}-hold-erase`, "2025-04-07");
    await holdDuring(() => call("POST", "/lifecycle/rights-requests", { subjectRef: `${run}-hold-erase` }));
  });

  await check("Two retention runs at once both succeed and delete each fact once", async () => {
    const prefix = await oldFacts("twice");
    const { purgeable } = await done("GET", "/retention/preview?dataCategory=WORK_FACT");
    let both!: Promise<Array<{ status: number; body: any }>>;
    await whileLocked("retention_run", async () => {
      both = Promise.all([purge(), purge()]);
      await sleep(1500);
    });
    const results = await both;
    assert.deepStrictEqual(results.map((r) => r.status), [200, 200]);
    assert.strictEqual(results[0].body.purged + results[1].body.purged, purgeable);
    assert.strictEqual(await factCount(prefix), 0);
  });

  await check("Two retention settings saved at once leave one in force", async () => {
    let both!: Promise<Array<{ status: number }>>;
    await whileLocked("audit_event", async () => {
      both = Promise.all([setClass(retentionDays - 1), setClass(retentionDays - 2)]);
      await sleep(1500);
    });
    assert.deepStrictEqual((await both).map((r) => r.status), [200, 200]);
    const active = await withTenant(tenantA, (tx) => tx.q("SELECT 1 FROM retention_class WHERE data_category = 'WORK_FACT' AND status = 'ACTIVE'"));
    assert.strictEqual(active.rowCount, 1);
    await setClass(retentionDays);
  });

  await check("Impossible review dates are refused", async () => {
    const res = await hold({ reviewDate: "2026-02-30" });
    await releaseHolds();
    assert.strictEqual(res.status, 400);
  });

  await check("Two acknowledgements of one correction record only the first", async () => {
    await load(`${run}-corr`, `${run}-corr`, "2025-04-08", "17:00", 1);
    await load(`${run}-corr`, `${run}-corr`, "2025-04-08", "15:00", 2);
    const correction = await done("POST", "/corrections/ingest", { connectionId, sourceRecordId: `${run}-corr`, revision: 2 });
    const ack = (reviewerNotes: string) => call("POST", `/corrections/${correction.id}/acknowledge`, { reviewerNotes });
    let both!: Promise<Array<{ status: number }>>;
    await whileLocked("audit_event", async () => {
      both = Promise.all([ack("first"), ack("second")]);
      await sleep(1500);
    });
    assert.deepStrictEqual((await both).map((r) => r.status).sort(), [200, 409]);
  });

  await check("Evidence packages and corrections need a read role", async () => {
    const operator = await person("INGESTION_OPERATOR");
    for (const path of ["/evidence-packages", "/corrections"]) {
      assert.strictEqual((await call("GET", path, undefined, operator)).status, 403, path);
    }
  });

  // -------- Exports --------
  async function download(exportId: string) {
    const link = await done("POST", `/exports/${exportId}/download-link`);
    const res = await fetch(origin + link.downloadUrl, { headers: { Authorization: `Bearer ${token}` } });
    assert.strictEqual(res.status, 200);
    return JSON.parse(await res.text());
  }

  await check("Only roles that may read the audit log can export or download it", async () => {
    const controlOwner = await person("CONTROL_OWNER");
    assert.strictEqual((await call("GET", "/audit-events", undefined, controlOwner)).status, 403);
    assert.strictEqual((await call("POST", "/exports", { exportType: "AUDIT_LOG" }, controlOwner)).status, 403);
    assert.strictEqual((await call("POST", "/exports", { exportType: "AUDIT_LOG", async: true }, controlOwner)).status, 403);
    const theirs = await done("POST", "/exports", { exportType: "AUDIT_LOG" });
    assert.strictEqual((await call("POST", `/exports/${theirs.id}/download-link`, undefined, controlOwner)).status, 403);
    const link = await done("POST", `/exports/${theirs.id}/download-link`);
    const stolen = await fetch(origin + link.downloadUrl, { headers: { Authorization: `Bearer ${controlOwner}` } });
    assert.strictEqual(stolen.status, 403, "download");
    const listed = await call("GET", "/exports?limit=200", undefined, controlOwner);
    assert.strictEqual(listed.status, 200);
    assert.ok(!listed.body.items.some((x: any) => x.exportType === "AUDIT_LOG"), "audit export listed");
  });

  await check("An audit export says when older events were left out", async () => {
    await withTenant(tenantA, (tx) => tx.q(
      `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
       SELECT tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs
       FROM audit_event, generate_series(1, 1100) LIMIT 1100`
    ));
    const bundle = await download((await done("POST", "/exports", { exportType: "AUDIT_LOG" })).id);
    assert.ok(verifyEvidenceBundle(bundle).valid);
    const scope = bundle.manifest.items.find((i: any) => i.type === "export_scope");
    assert.ok(scope, "no statement of what the export covers");
    const stated = JSON.parse(bundle.itemsFiles[scope.objectKey]);
    assert.deepStrictEqual([stated.included, stated.truncated], [1000, true]);
  });

  // -------- Evidence packages --------
  // A verified control, so there are compared releases to carry
  async function release(month: string, until: string): Promise<string> {
    const people = Array.from({ length: 10 }, (_, i) => `gov-${run}-${i}`);
    const date = `2025-${month}-04`;
    for (const p of people) await load(`${p}-${date}`, p, date, until);
    const result = await call("POST", "/releases/query", {
      query: { metricId: "BOUNDARY_INTRUSION_SHARE", cohortRef: `org:gov-${run}`, periodStart: `2025-${month}-01`, periodEnd: `2025-${month}-29` },
      customCohortMembers: people
    }, admin);
    assert.strictEqual(result.body.status, "RELEASED", `release ${month}: ${JSON.stringify(result.body)}`);
    return result.body.releaseId;
  }
  const before = await release("05", "22:00");
  const after = await release("09", "18:00");

  const hazardId = (await done("POST", "/hazards", { title: `Governance ${run}`, originatingReleaseId: seedRelease })).id;
  const causeId = (await done("POST", `/hazards/${hazardId}/causes`, { statement: "Deadlines land after close of business" })).id;
  await done("POST", `/hazards/${hazardId}/causes/${causeId}/review`, { status: "REVIEWED_ACCEPTED" });
  const control = await done("POST", "/controls", { hazardId, causeId, scope: "Litigation team", objective: "Reduce late handoffs", dueDate: "2027-06-30", verificationPlan: { direction: "DECREASE" } });
  await done("POST", `/controls/${control.id}/approve`, undefined, { "If-Match": String(control.version) });
  await done("POST", `/controls/${control.id}/implementation`, { kind: "MANUAL", completedOn: "2025-07-01", evidenceRefs: ["receipt://rota"] });
  await done("POST", `/controls/${control.id}/verification/pin`, { baselineReleaseId: before });
  await done("POST", `/controls/${control.id}/verification/conclude`, { outcome: "EFFECTIVE", postReleaseId: after, residualRisk: "Residual noted" });

  const issue = (body: object) => call("POST", "/evidence-packages", body);
  const pkg = (await issue({ hazardId })).body;

  await check("An evidence package holds the releases its verification compared, and issuing it is audited", async () => {
    const releases = pkg.items.filter((i: any) => i.itemType === "released_artifact").map((i: any) => i.itemId);
    for (const id of [seedRelease, before, after]) assert.ok(releases.includes(id), `release ${id} missing`);
    const audit = await withTenant(tenantA, (tx) => tx.q("SELECT 1 FROM audit_event WHERE command = 'evidence_package.issue' AND resource_id = $1", [pkg.id]));
    assert.strictEqual(audit.rowCount, 1, "issuance not audited");
  });

  await check("An exported evidence package carries the evidence, matching what was issued", async () => {
    const bundle = await download((await done("POST", "/exports", { exportType: "EVIDENCE_PACKAGE", packageId: pkg.id })).id);
    const verdict = verifyEvidenceBundle(bundle);
    assert.ok(verdict.valid, verdict.errors.slice(0, 3).join("; "));
    const exported = new Set(bundle.manifest.items.map((i: any) => i.sha256));
    assert.ok(exported.has(pkg.manifestHash), "issued manifest missing");
    for (const item of pkg.items) assert.ok(exported.has(item.sha256), `contents of ${item.itemType} missing`);
  });

  await check("Verification fails when an item's record no longer matches the issued manifest", async () => {
    const copy = (await issue({ hazardId })).body;
    assert.strictEqual((await done("GET", `/evidence-packages/${copy.id}/verify`)).verified, true);
    const [a, b] = copy.items;
    // Point one item at another stored object, which hashes correctly on its own
    await withTenant(tenantA, (tx) => tx.q(
      "UPDATE evidence_item SET sha256 = $1, object_key = $2 WHERE package_id = $3 AND item_type = $4 AND item_id = $5",
      [b.sha256, b.objectKey, copy.id, a.itemType, a.itemId]
    ));
    assert.strictEqual((await done("GET", `/evidence-packages/${copy.id}/verify`)).verified, false);
  });

  await check("A package can only supersede the current package of the same hazard", async () => {
    assert.strictEqual((await issue({ hazardId, supersedesId: crypto.randomUUID() })).status, 404);
    const otherHazard = (await done("POST", "/hazards", { title: `Other ${run}`, originatingReleaseId: seedRelease })).id;
    assert.strictEqual((await issue({ hazardId: otherHazard, supersedesId: pkg.id })).status, 400);
    assert.strictEqual((await issue({ hazardId, supersedesId: pkg.id })).status, 201);
    assert.strictEqual((await done("GET", `/evidence-packages/${pkg.id}`)).state, "SUPERSEDED");
    assert.strictEqual((await issue({ hazardId, supersedesId: pkg.id })).status, 409);
  });

  server.close();
  console.log(`\n${failed === 0 ? "\x1b[32mPASSED" : "\x1b[31mFAILED"}: ${passed} passed, ${failed} failed\x1b[0m`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
