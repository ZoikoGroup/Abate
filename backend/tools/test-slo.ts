// backend/tools/test-slo.ts
// B8 gate: drives the real HTTP app on an ephemeral port, then checks the SLO report against the
// register targets and the zero-impersonation / safe-error contract end to end.
import assert from "node:assert";
import crypto from "node:crypto";
import { AddressInfo } from "node:net";
import { app } from "../src/index";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { createSuperAdminToken } from "../src/domains/support";
import { revokeAdminSession } from "../src/platform/session-store";
import { withPlatformAdmin } from "../src/platform/db/with-tenant";

console.log("\x1b[36m=== Abate Task Runner: test-slo (B8 SLO & Support Gates) ===\x1b[0m");

const PER_CLASS = 120;
const CONCURRENCY = 8;
let passed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err.message}`);
    process.exit(1);
  }
}

// Response.json() is typed Promise<unknown> in current Node typings; these gates inspect loose JSON shapes.
async function readJson(res: Response | Promise<Response>): Promise<any> {
  return (await res).json();
}

async function pool<T>(tasks: Array<() => Promise<T>>, width: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]!();
    }
  }));
  return out;
}

async function run() {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = (path: string, init: RequestInit & { token?: string; key?: string } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    if (init.key) headers["idempotency-key"] = init.key;
    return fetch(`${base}${path}`, { ...init, headers });
  };

  const tokenRes = await call("/api/v2/auth/token", {
    method: "POST",
    body: JSON.stringify({ tenantId: GOLDEN_01.tenantA.id, subject: "auth0|user-tenant-a-risk-owner", role: "RISK_OWNER" })
  });
  const tenantToken = (await readJson(tokenRes)).token as string;
  const supportToken = (await readJson(call("/api/v2/auth/support-token", {
    method: "POST",
    body: JSON.stringify({ operator: "ops.slo-gate" })
  }))).token as string;

  // Fixtures seed asynchronously on import; wait until the tenant resolves
  for (let i = 0; i < 50; i++) {
    if ((await call("/api/v2/tenants/current", { token: tenantToken })).ok) break;
    await new Promise(r => setTimeout(r, 100));
  }

  // Synthetic load across the three B8 classes
  const reads = ["/api/v2/organizations", "/api/v2/connections", "/api/v2/retention", "/api/v2/hazards", "/api/v2/receipts"];
  const tasks: Array<() => Promise<number>> = [];
  for (let i = 0; i < PER_CLASS; i++) {
    tasks.push(async () => (await call(reads[i % reads.length]!, { token: tenantToken })).status);
    tasks.push(async () => (await call("/api/v2/organizations", {
      method: "POST", token: tenantToken, key: `slo-${crypto.randomUUID()}`, body: JSON.stringify({ name: `SLO Practice ${i}` })
    })).status);
    tasks.push(async () => (await call("/api/v2/releases/query", {
      method: "POST", token: tenantToken, body: JSON.stringify({ query: { releaseClass: "CLASS_B" } })
    })).status);
  }
  const statuses = await pool(tasks, CONCURRENCY);
  const serverErrors = statuses.filter(s => s >= 500).length;

  const sloRes = await call("/api/v2/ops/slo", { token: supportToken });
  const report = await readJson(sloRes);

  console.log(`  Load: ${tasks.length} requests, ${serverErrors} server errors`);
  for (const l of report.latency) {
    console.log(`    ${l.routeClass.padEnd(18)} p95 ${String(l.p95Ms).padStart(7)} ms / target ${l.targetP95Ms} ms  (${l.requests} req) ${l.status}`);
  }
  console.log(`    AVAILABILITY       ${(report.availability.ratio * 100).toFixed(3)}% / target ${report.availability.target * 100}%  ${report.availability.status}`);

  await check("SLO: every class meets its register p95 target under load", async () => {
    assert.strictEqual(sloRes.status, 200);
    for (const l of report.latency) {
      assert.ok(l.requests >= PER_CLASS, `${l.routeClass} must have been exercised`);
      assert.strictEqual(l.status, "MET", `${l.routeClass} p95 ${l.p95Ms}ms exceeds ${l.targetP95Ms}ms`);
    }
  });

  await check("SLO: availability meets 99.9% with no server errors in the window", async () => {
    assert.strictEqual(serverErrors, 0);
    assert.strictEqual(report.availability.status, "MET");
    assert.strictEqual(report.overall, "MET");
  });

  await check("Zero impersonation: support token is refused on tenant routes; tenant token is refused on ops routes", async () => {
    assert.strictEqual((await call("/api/v2/organizations", { token: supportToken })).status, 401);
    assert.strictEqual((await call("/api/v2/support/diagnostic-receipts", { method: "POST", token: supportToken, key: crypto.randomUUID() })).status, 401);
    assert.strictEqual((await call("/api/v2/ops/slo", { token: tenantToken })).status, 401);
    assert.strictEqual((await call("/api/v2/ops/requests/x", { token: tenantToken })).status, 401);
    assert.strictEqual((await call("/api/v2/ops/slo")).status, 401);
  });

  await check("Support correlation: a reported requestId resolves to a content-free record (route template, no ids)", async () => {
    const missingId = crypto.randomUUID();
    const failed = await call(`/api/v2/organizations/${missingId}`, { token: tenantToken });
    const body = await readJson(failed);
    assert.strictEqual(failed.status, 404);
    assert.strictEqual(body.requestId, failed.headers.get("x-request-id"), "Error body and header must carry the same id");

    const lookup = await call(`/api/v2/ops/requests/${body.requestId}`, { token: supportToken });
    const record = await readJson(lookup);
    assert.strictEqual(lookup.status, 200);
    assert.strictEqual(record.route, "/api/v2/organizations/:id");
    assert.strictEqual(record.errorCode, "NOT_FOUND");
    const dump = JSON.stringify(record);
    for (const secret of [missingId, GOLDEN_01.tenantA.id, "auth0|user-tenant-a-risk-owner", tenantToken]) {
      assert.ok(!dump.includes(secret), "Ops record must not contain raw ids, tenant, subject or credentials");
    }
  });

  await check("Safe errors: malformed JSON gets the JSON error envelope, never an HTML stack page", async () => {
    const bad = await fetch(`${base}/api/v2/organizations`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tenantToken}`, "idempotency-key": "k" },
      body: "{ not json"
    });
    const text = await bad.text();
    assert.strictEqual(bad.status, 400);
    assert.ok(!/<html|at .*\(.*:\d+:\d+\)/i.test(text), "No HTML or stack frames in error responses");
    assert.strictEqual(JSON.parse(text).code, "VALIDATION");
  });

  await check("Signed diagnostics: tenant-issued receipt verifies for support; an edited copy does not", async () => {
    const issued = await readJson(call("/api/v2/support/diagnostic-receipts", { method: "POST", token: tenantToken, key: crypto.randomUUID() }));
    const verify = async (receipt: unknown) =>
      (await readJson(call("/api/v2/ops/diagnostic-receipts/verify", { method: "POST", token: supportToken, body: JSON.stringify(receipt) }))).valid;
    assert.strictEqual(await verify(issued), true);
    assert.strictEqual(await verify({ ...issued, generatedAt: new Date(0).toISOString() }), false);
  });

  await check("Kill switches: only a support operator can read or flip them; tenants get a read-only view", async () => {
    const reason = `SLO gate re-enable check ${crypto.randomUUID()}`;
    const flip = (token?: string, body: Record<string, unknown> = { scope: "use_case:explain_release", active: false, reason }) =>
      call("/api/v2/ops/kill-switches", { method: "POST", ...(token ? { token } : {}), body: JSON.stringify(body) });
    assert.strictEqual((await flip()).status, 401, "Unauthenticated callers must not change global AI state");
    assert.strictEqual((await flip(tenantToken)).status, 401, "Tenant tokens must not change global AI state");
    const noReason = await flip(supportToken, { scope: "use_case:explain_release", active: false });
    assert.strictEqual(noReason.status, 400, "The ops plane must refuse a kill-switch change without a reason");
    const bySupport = await flip(supportToken);
    assert.strictEqual(bySupport.status, 200);
    assert.strictEqual((await readJson(bySupport)).changed_by, "ops.slo-gate", "The operator is recorded");
    const audited = await withPlatformAdmin(async (tx) =>
      (await tx.q("SELECT operator, action, target_id, reason FROM platform_audit_event WHERE reason = $1", [reason])).rows
    ).then(rows => rows.filter((r: any) => r.reason === reason)); // the memory store ignores the WHERE clause
    assert.strictEqual(audited.length, 1, "Every ops kill-switch change must be written to the platform audit log");
    assert.strictEqual(audited[0].operator, "ops.slo-gate");
    assert.strictEqual(audited[0].action, "ops.kill_switch.deactivate");
    assert.strictEqual(audited[0].target_id, "use_case:explain_release");
    assert.strictEqual((await call("/api/v2/ops/kill-switches")).status, 401);
    assert.strictEqual((await call("/api/v2/ai/kill-switches", { token: tenantToken })).status, 200);
  });

  await check("Revocation: a logged-out platform operator session is refused on the ops plane, not only /admin", async () => {
    const sessionId = crypto.randomUUID();
    const adminToken = createSuperAdminToken({ operator: "ops.revoked-admin", sessionId, stepUpAt: Math.floor(Date.now() / 1000) });
    assert.strictEqual((await call("/api/v2/ops/kill-switches", { token: adminToken })).status, 200, "A live session works before logout");
    await revokeAdminSession(sessionId, "ADMIN_LOGOUT");
    assert.strictEqual((await call("/api/v2/ops/kill-switches", { token: adminToken })).status, 401);
    const flipAfterLogout = await call("/api/v2/ops/kill-switches", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({ scope: "all_ai", active: false, reason: "Attempt after logout" })
    });
    assert.strictEqual(flipAfterLogout.status, 401, "A revoked session must not change global AI state");
  });

  await check("Membership: a valid token for a subject with no membership is refused on every Phase 6 route", async () => {
    const strangerToken = (await readJson(call("/api/v2/auth/token", {
      method: "POST",
      body: JSON.stringify({ tenantId: GOLDEN_01.tenantA.id, subject: "auth0|not-a-member", role: "RISK_OWNER" })
    }))).token as string;
    const probes: Array<[string, RequestInit]> = [
      ["/api/v2/entitlements", {}],
      ["/api/v2/policy/resolution", {}],
      ["/api/v2/ai/runs", {}],
      ["/api/v2/evidence-packages/00000000-0000-4000-a000-000000000001", {}],
      ["/api/v2/corrections/ingest", { method: "POST", body: "{}" }],
      ["/api/v2/lifecycle/rights-requests", { method: "POST", body: JSON.stringify({ subjectPseudonym: "x" }) }],
      ["/api/v2/actions/proposals", { method: "POST", body: JSON.stringify({ tool: "ticket_notification", target: "t", params: {}, resourceVersion: 1, approvalRef: GOLDEN_01.approvedControl.approvalId }) }]
    ];
    for (const [path, init] of probes) {
      assert.strictEqual((await call(path, { ...init, token: strangerToken, key: crypto.randomUUID() })).status, 403, path);
    }
  });

  server.close();
  console.log(`\x1b[32m[SUCCESS] All ${passed} SLO and support gates passed.\x1b[0m`);
  process.exit(0);
}

run().catch(err => {
  console.error("\x1b[31m[SLO GATE FAILED]\x1b[0m", err);
  process.exit(1);
});
