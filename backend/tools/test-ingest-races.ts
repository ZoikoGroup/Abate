// backend/tools/test-ingest-races.ts
// Ingestion rules that only a live PostgreSQL can prove: connection state under overlapping requests, batch
// identity, what a retry completes, and what re-delivery may not bring back.
//
// Overlap is forced, not left to timing: a separate session holds the connection row while the requests arrive.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { Client } from "pg";

let passed = 0;

async function check(name: string, fn: () => Promise<void>) {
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
  console.log("\x1b[36m=== Abate Ingestion Race & Ledger Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withProtectedCompute, withTenant } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { signConnectorWebhook, verifyConnectorWebhookRequest } = await import("../src/domains/ingest/webhook-auth.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL (row locks and roles). Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;
  const tenantA = GOLDEN_01.tenantA.id;
  const token = createDevToken({ tenantId: tenantA, subject: "auth0|user-tenant-a-risk-owner", role: "EMPLOYER_ADMIN" });
  const unique = () => crypto.randomUUID().slice(0, 8);

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json: any = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }

  const interval = (recordId: string, extra: Record<string, unknown> = {}, start = "2026-02-10T09:00:00Z") => ({
    recordId,
    revision: 1,
    subjectRef: "race-emp-1",
    startUtc: start,
    endUtc: new Date(Date.parse(start) + 3600_000).toISOString(),
    workTz: "Europe/London",
    kind: "WORK",
    ...extra
  });

  const send = (connectionId: string, batchId: string, items: unknown[], headers: Record<string, string> = {}) =>
    call("POST", "/connectors/zoikotime/batches", { connectionId, batchId, items }, headers);

  const contracts = await call("GET", "/source-contracts");
  const contractId = contracts.body.find((c: any) => c.source === "ZoikoTime" && c.status === "ACTIVE").id;

  async function newConnection(): Promise<string> {
    const res = await call("POST", "/connections", { source: "ZoikoTime", contractId }, { "Idempotency-Key": crypto.randomUUID() });
    assert.strictEqual(res.status, 200, `connection create failed: ${res.status}`);
    return String(res.body.id);
  }

  const connection = (id: string) =>
    withTenant(tenantA, async (tx) => (await tx.q("SELECT state, last_success_at FROM connection WHERE id = $1", [id])).rows[0]);

  /** Holds the connection row while `first` and then `second` arrive, so both are in flight together. */
  async function overlapping<A, B>(connectionId: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
    const holder = new Client({ connectionString: cfg.databaseUrlApp });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 500));
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      const locked = await holder.query("SELECT 1 FROM connection WHERE id = $1 FOR UPDATE", [connectionId]);
      assert.strictEqual(locked.rowCount, 1, "the connection to lock must exist");
      const a = first();
      await pause();
      const b = second();
      await pause();
      await holder.query("COMMIT");
      return await Promise.all([a, b]);
    } finally {
      await holder.end();
    }
  }

  await check("A disconnected connection cannot be revived by an overlapping resume", async () => {
    const id = await newConnection();
    await call("POST", `/connections/${id}/pause`);
    const [disconnect, resume] = await overlapping(
      id,
      () => call("POST", `/connections/${id}/disconnect`),
      () => call("POST", `/connections/${id}/resume`)
    );
    assert.deepStrictEqual([disconnect.status, resume.status], [200, 409]);
    assert.strictEqual((await connection(id)).state, "DISCONNECTED");
  });

  await check("A batch arriving behind a disconnect is refused", async () => {
    const id = await newConnection();
    const [disconnect, batch] = await overlapping(
      id,
      () => call("POST", `/connections/${id}/disconnect`),
      () => send(id, `late-${unique()}`, [interval(`late-${unique()}`)])
    );
    assert.deepStrictEqual([disconnect.status, batch.status], [200, 403]);
  });

  await check("If-Match is checked against the state at the time of the change", async () => {
    const id = await newConnection();
    const [first, second] = await overlapping(
      id,
      () => call("POST", `/connections/${id}/pause`, undefined, { "If-Match": '"ACTIVE"' }),
      () => call("POST", `/connections/${id}/suspend`, undefined, { "If-Match": '"ACTIVE"' })
    );
    assert.deepStrictEqual([first.status, second.status], [200, 409]);
  });

  await check("Two connections may use the same batch id", async () => {
    const batchId = `shared-${unique()}`;
    const first = await send(await newConnection(), batchId, [interval(`s1-${unique()}`)]);
    const second = await send(await newConnection(), batchId, [interval(`s2-${unique()}`)]);
    assert.deepStrictEqual([first.status, second.status], [200, 200]);
    assert.strictEqual(second.body.accepted, 1);
  });

  await check("A batch resent under another Idempotency-Key is a conflict, not a server error", async () => {
    const id = await newConnection();
    const batchId = `again-${unique()}`;
    const items = [interval(`ag-${unique()}`)];
    await send(id, batchId, items);
    const again = await send(id, batchId, items, { "Idempotency-Key": crypto.randomUUID() });
    assert.strictEqual(again.status, 409);
  });

  await check("A batch with nothing usable in it does not make the connection look fresh", async () => {
    const id = await newConnection();
    const bad = interval(`bad-${unique()}`);
    const res = await send(id, `bad-${unique()}`, [{ ...bad, endUtc: bad.startUtc }]);
    assert.strictEqual(res.body.rejected, 1);
    assert.strictEqual((await connection(id)).last_success_at, null);
  });

  const snapshot = (start: string, end: string) =>
    withProtectedCompute(tenantA, async (tx) => {
      const id = crypto.randomUUID();
      await tx.q(
        `INSERT INTO metric_snapshot (id, tenant_id, metric_id, metric_version, cohort_ref, period_start, period_end,
           source_cutoff, code_digest, membership_version, value, quality, contributor_count, lineage)
         VALUES ($1, $2, 'RACE_METRIC', 1, $3, $4, $5, now(), 'd', 'v', 1, 'VALID', 10, '{}')`,
        [id, tenantA, id, start, end]
      );
      return id;
    });
  const isStale = (id: string) =>
    withProtectedCompute(tenantA, async (tx) => (await tx.q("SELECT is_stale FROM metric_snapshot WHERE id = $1", [id])).rows[0].is_stale);

  await check("A correction that moves a shift marks both the old and the new period stale", async () => {
    const id = await newConnection();
    const record = `mv-${unique()}`;
    const oldWeek = await snapshot("2026-01-05", "2026-01-12");
    const newWeek = await snapshot("2026-01-19", "2026-01-26");
    await send(id, `mv1-${unique()}`, [interval(record, {}, "2026-01-06T09:00:00Z")]);
    await send(id, `mv2-${unique()}`, [interval(record, { revision: 2 }, "2026-01-20T09:00:00Z")]);
    assert.deepStrictEqual([await isStale(oldWeek), await isStale(newWeek)], [true, true]);
  });

  await check("A retry finishes the stale marking that failed after the facts were committed", async () => {
    const id = await newConnection();
    const record = `rt-${unique()}`;
    const week = await snapshot("2025-12-01", "2025-12-08");
    await send(id, `rt1-${unique()}`, [interval(record, {}, "2025-12-02T09:00:00Z")]);
    const batchId = `rt2-${unique()}`;
    const items = [interval(record, { revision: 2 }, "2025-12-02T10:00:00Z")];

    // Stands in for any failure between the two transactions: the marking role cannot write once
    const owner = new Client({ connectionString: cfg.databaseUrlMigrator });
    await owner.connect();
    try {
      await owner.query("REVOKE UPDATE ON metric_snapshot FROM abate_protected_compute");
      try {
        assert.strictEqual((await send(id, batchId, items)).status, 500);
      } finally {
        await owner.query("GRANT UPDATE ON metric_snapshot TO abate_protected_compute");
      }
    } finally {
      await owner.end();
    }
    assert.strictEqual((await send(id, batchId, items)).status, 200);
    assert.strictEqual(await isStale(week), true);
  });

  await check("Two Unicode spellings of one employee id are accepted as one person", async () => {
    const res = await send(await newConnection(), `nfc-${unique()}`, [
      interval(`n1-${unique()}`, { subjectRef: "jos\u00e9-race" }),
      interval(`n2-${unique()}`, { subjectRef: "jose\u0301-race" })
    ]);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.accepted, 2);
  });

  await check("Re-delivery does not re-link an erased person's id", async () => {
    const id = await newConnection();
    const subjectRef = `erase-${unique()}`;
    const batchId = `er-${unique()}`;
    const items = [interval(`er-${unique()}`, { subjectRef })];
    const { withIdentity } = await import("../src/platform/db/with-tenant.js");
    const links = () =>
      withIdentity(tenantA, async (tx) =>
        Number((await tx.q("SELECT count(*)::int AS n FROM identity_map WHERE source_subject_ref = $1", [subjectRef])).rows[0].n)
      );
    await send(id, batchId, items);
    assert.strictEqual(await links(), 1);
    const erased = await call("POST", "/lifecycle/rights-requests", { subjectRef }, { "Idempotency-Key": crypto.randomUUID() });
    assert.strictEqual(erased.status, 200);
    await send(id, batchId, items);
    await send(id, `er2-${unique()}`, items);
    assert.strictEqual(await links(), 0);
  });

  await check("Work facts of one connection are found behind 1000 newer rows", async () => {
    const quiet = await newConnection();
    const busy = await newConnection();
    await send(quiet, `q-${unique()}`, [interval(`q-${unique()}`)]);
    const prefix = unique();
    await send(busy, `bz-${unique()}`, Array.from({ length: 1000 }, (_, i) => interval(`${prefix}-${i}`)));
    const facts = await call("GET", `/work-facts?connectionId=${quiet}`);
    assert.strictEqual(facts.body.length, 1);
  });

  await check("A signed webhook cannot be replayed by re-casing or padding its signature", async () => {
    const secret = "race-suite-webhook-secret-0123456789";
    const body = { batchId: unique() };
    const signed = signConnectorWebhook({ secret, timestampSec: Math.floor(Date.now() / 1000), nonce: unique(), body });
    const verify = (signatureHeader: string) => verifyConnectorWebhookRequest({ secret, signatureHeader, body });
    verify(signed);
    const [head, signature] = signed.split("v1=");
    for (const variant of [signed, `${head}v1=${signature.toUpperCase()}`, `${signed}zz`]) {
      assert.throws(() => verify(variant), /Replayed/);
    }
  });

  console.log(`\n\x1b[32m[SUCCESS] All ${passed} ingestion race & ledger checks PASSED.\x1b[0m`);
  server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
