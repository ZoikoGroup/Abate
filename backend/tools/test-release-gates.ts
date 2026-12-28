// backend/tools/test-release-gates.ts
// What a published number may and may not be: measured per person and time zone from the latest revisions,
// and refused when it would single someone out or the caller has no business asking. Needs live PostgreSQL.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";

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
  console.log("\x1b[36m=== Abate Release Gate Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { compileRelease } = await import("../src/domains/privacy/compile-release.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL. Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;
  const tenantA = GOLDEN_01.tenantA.id;
  const token = createDevToken({ tenantId: tenantA, subject: "auth0|user-tenant-a-risk-owner", role: "EMPLOYER_ADMIN" });
  const run = crypto.randomUUID().slice(0, 8);

  async function call(method: string, path: string, body?: unknown, as = token) {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), Authorization: `Bearer ${as}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }

  const contracts = await call("GET", "/source-contracts");
  const contractId = contracts.body.find((c: any) => c.source === "ZoikoTime" && c.status === "ACTIVE").id;
  const connectionId = (await call("POST", "/connections", { source: "ZoikoTime", contractId })).body.id;

  const people = (group: string, n: number) => Array.from({ length: n }, (_, i) => `${group}-${run}-${i}`);
  const shift = (person: string, date: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({
    recordId: `${person}-${date}`,
    revision: 1,
    subjectRef: person,
    startUtc: `${date}T${from}:00Z`,
    endUtc: `${date}T${to}:00Z`,
    workTz: "UTC",
    kind: "WORK",
    ...extra
  });
  async function load(items: unknown[]) {
    const res = await call("POST", "/connectors/zoikotime/batches", { connectionId, batchId: crypto.randomUUID(), items });
    assert.strictEqual(res.body.accepted, items.length, `load failed: ${res.status}`);
  }
  const window = (month: string) => ({ periodStart: `2025-${month}-01`, periodEnd: `2025-${month}-29` });
  const query = (members: string[], period: { periodStart: string; periodEnd: string }, extra: Record<string, unknown> = {}, as = token) =>
    call("POST", "/releases/query", {
      query: { metricId: "BOUNDARY_INTRUSION_SHARE", cohortRef: `org:${crypto.randomUUID()}`, ...period, ...extra },
      customCohortMembers: members
    }, as);

  await check("Hours are counted per person, not merged across the cohort", async () => {
    const p = people("sum", 10);
    // Nine work 09-17 and one 17-19: 2 of 74 hours are outside schedule
    await load([...p.slice(0, 9).map((s) => shift(s, "2025-01-07", "09:00", "17:00")), shift(p[9], "2025-01-07", "17:00", "19:00")]);
    assert.strictEqual((await query(p, window("01"))).body.value, 2.7);
  });

  await check("Each person is measured in the time zone of their own records", async () => {
    const p = people("tz", 12);
    await load([
      ...p.slice(0, 6).map((s) => shift(s, "2025-02-04", "09:00", "17:00", { workTz: "Europe/London" })),
      ...p.slice(6).map((s) => shift(s, "2025-02-04", "03:30", "11:30", { workTz: "Asia/Kolkata" }))
    ]);
    assert.strictEqual((await query(p, { periodStart: "2025-02-01", periodEnd: "2025-03-01" })).body.value, 0);
  });

  await check("A correction that turns late work into a break replaces the old revision", async () => {
    const p = people("cor", 10);
    await load([...p.map((s) => shift(s, "2025-03-04", "09:00", "17:00")), ...p.map((s) => shift(s, "2025-03-05", "17:00", "19:00"))]);
    await load(p.map((s) => shift(s, "2025-03-05", "17:00", "19:00", { revision: 2, kind: "BREAK_UNPAID" })));
    assert.strictEqual((await query(p, window("03"))).body.value, 0);
  });

  await check("Another metric name cannot be used to get round differencing", async () => {
    const p = people("met", 11);
    await load(p.map((s) => shift(s, "2025-04-07", "09:00", "17:00")));
    assert.strictEqual((await query(p.slice(0, 10), window("04"))).body.status, "RELEASED");
    assert.strictEqual((await query(p, window("04"), { metricId: "anything-else" })).status, 400);
    const underAnotherName = await compileRelease(
      tenantA,
      { metricId: `OTHER_${run}`, metricVersion: 1, cohortRef: "org:other", releaseClass: "CLASS_B", periodStart: "2025-04-01T00:00:00Z", periodEnd: "2025-04-29T00:00:00Z" },
      p
    );
    assert.strictEqual(underAnotherName.status, "UNAVAILABLE");
  });

  await check("Differencing is checked on the people measured, not only on cohort members", async () => {
    const p = people("gap", 11);
    await load(p.map((s) => shift(s, "2025-05-06", "09:00", "17:00")));
    assert.strictEqual((await query(p.slice(0, 10), window("05"))).body.status, "RELEASED");
    // Five more members, so the cohorts look far apart, but only one of them has any data
    assert.strictEqual((await query([...p, ...people("silent", 4)], window("05"))).body.status, "UNAVAILABLE");
  });

  await check("A window that has not ended is not released", async () => {
    const day = 24 * 3600 * 1000;
    const date = (offset: number) => new Date(Date.now() + offset * day).toISOString().slice(0, 10);
    const res = await query(people("open", 10), { periodStart: date(-27), periodEnd: date(3) });
    assert.strictEqual(res.body.status, "UNAVAILABLE");
  });

  await check("Roles without read access cannot compile or read releases", async () => {
    const org = await withTenant(tenantA, async (tx) =>
      String((await tx.q("SELECT id FROM organization WHERE tenant_id = $1 ORDER BY id LIMIT 1", [tenantA])).rows[0].id)
    );
    for (const role of ["MEMBER", "INGESTION_OPERATOR"]) {
      const subject = `release-gates|${role}|${run}`;
      await withTenant(tenantA, async (tx) => {
        const id = crypto.randomUUID();
        await tx.q(
          "INSERT INTO principal (id, tenant_id, external_subject, kind) SELECT $1, $2, $3, kind FROM principal LIMIT 1",
          [id, tenantA, subject]
        );
        await tx.q(
          "INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from) VALUES ($1, $2, $3, $4, $5, '2020-01-01')",
          [crypto.randomUUID(), tenantA, id, org, role]
        );
      });
      const as = createDevToken({ tenantId: tenantA, subject, role });
      const statuses = [
        (await query(people("role", 10), window("07"), {}, as)).status,
        (await call("GET", "/metrics/definitions", undefined, as)).status,
        (await call("GET", `/releases/${crypto.randomUUID()}`, undefined, as)).status
      ];
      assert.deepStrictEqual(statuses, [403, 403, 403], role);
    }
  });

  await check("Membership-backed org cohort (no customCohortMembers) resolves principal.external_subject on live Postgres", async () => {
    // A dedicated organization with its own members: the seeded org has already been published by earlier
    // suites on this database, so a near-identical cohort would (correctly) be refused by the differencing guard.
    const orgId = crypto.randomUUID();
    await withTenant(tenantA, async (tx) => {
      const parentId = String((await tx.q("SELECT id FROM organization WHERE tenant_id = $1 ORDER BY id LIMIT 1", [tenantA])).rows[0].id);
      await tx.q("INSERT INTO organization (id, tenant_id, parent_id, name) VALUES ($1, $2, $3, $4)", [
        orgId,
        tenantA,
        parentId,
        `Release gates membership cohort ${run}`
      ]);
      for (let i = 0; i < 12; i++) {
        const principalId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO principal (id, tenant_id, external_subject, kind) SELECT $1, $2, $3, kind FROM principal LIMIT 1",
          [principalId, tenantA, `release-gates|org-member|${run}|${i}`]
        );
        await tx.q(
          "INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from) VALUES ($1, $2, $3, $4, 'MEMBER', '2020-01-01')",
          [crypto.randomUUID(), tenantA, principalId, orgId]
        );
      }
    });
    const principals = await withTenant(tenantA, async (tx) =>
      (await tx.q(
        `SELECT DISTINCT p.external_subject
         FROM effective_membership m
         JOIN principal p ON p.id = m.principal_id
         WHERE m.tenant_id = $1 AND m.organization_id = $2`,
        [tenantA, orgId]
      )).rows.map((r: any) => String(r.external_subject))
    );
    assert.ok(principals.length >= 10, `expected >= 10 seeded org members, got ${principals.length}`);
    // Use an ended 31-day window inside the cohort's effective_membership valid_from range.
    const dayMs = 24 * 3600 * 1000;
    const periodEnd = new Date(Date.now() - 2 * dayMs).toISOString();
    const periodStart = new Date(Date.now() - 33 * dayMs).toISOString();
    const factDay = new Date(Date.now() - 7 * dayMs).toISOString().slice(0, 10);
    await load(principals.map((sub) => shift(sub, factDay, "20:00", "21:00")));
    const res = await call("POST", "/releases/query", {
      query: { metricId: "BOUNDARY_INTRUSION_SHARE", cohortRef: `org:${orgId}`, periodStart, periodEnd }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, "RELEASED");
    assert.strictEqual(res.body.value, 100, "Membership-backed org query must compute 100% from ingested external_subject facts");

    // Verify CSV channel parity: includes Limits & Assurance Label, zero contributor counts
    const csvRes = await fetch(`${base}/releases/${res.body.releaseId}/export.csv`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("Limits,Assurance Label"), "CSV export must include Limits and Assurance Label columns");
    assert.ok(!/contributor_count/i.test(csvText), "CSV export must never expose contributor_count");
  });

  await check("Metric recalculation rejects unknown metric IDs", async () => {
    const bad = await call("POST", "/metrics/UNKNOWN_METRIC/recalculate", {});
    assert.strictEqual(bad.status, 400);
  });

  server.close();
  if (failed > 0) {
    console.error(`\n${failed} release gate checks FAILED (${passed} passed).`);
    process.exit(1);
  }
  console.log(`\n\x1b[32m[SUCCESS] All ${passed} release gate checks PASSED.\x1b[0m`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
