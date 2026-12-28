// backend/tools/test-action-integrity.ts
// Bounded AI and external actions: a kill switch stops what it names, a draft is accepted once, and an action
// is never reported as unsent when it may have reached the provider. Needs live PostgreSQL, because it forces
// overlapping requests with database locks.

import assert from "node:assert";
import crypto from "node:crypto";
import http from "node:http";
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

// A local stand-in for a model or action provider. Records what it received before answering.
async function fakeProvider(answer: (res: http.ServerResponse, req: http.IncomingMessage) => void) {
  const received: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push(body);
      answer(res, req);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    received,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); })
  };
}

async function main() {
  console.log("\x1b[36m=== Abate AI & Action Integrity Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant, withPlatformAdmin } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { createSupportToken } = await import("../src/domains/support/support-auth.js");
  const { providers } = await import("../src/domains/ai/gateway.js");
  const { HttpModelProvider } = await import("../src/domains/ai/providers/http-model-provider.js");
  const { toolProviders } = await import("../src/domains/actions/dispatch.js");
  const { HttpActionProvider } = await import("../src/domains/actions/providers/http-action-provider.js");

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
  const support = createSupportToken({ operator: "integrity-suite" });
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
  const explain = () => call("POST", "/ai/explain-release", { releaseId: seedRelease });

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

  // Swaps the model for one that answers with a given claim
  async function withModelClaim(text: string, fn: () => Promise<void>) {
    const original = providers["zoiko-mock"]!;
    providers["zoiko-mock"] = {
      name: "zoiko-mock",
      region: "eu-west-2",
      async generate() {
        return {
          text: JSON.stringify({ title: "Cohort analysis", claims: [{ id: "c1", text, citations: [`release:${seedRelease}`] }], uncertainty: "Cohort condition only." }),
          usage: { tokensIn: 1, tokensOut: 1, costMinor: 1 }
        };
      }
    };
    try {
      await fn();
    } finally {
      providers["zoiko-mock"] = original;
    }
  }

  async function newHazard(title: string) {
    const hazard = await done("POST", "/hazards", { title: `${title} ${run}`, originatingReleaseId: seedRelease });
    const cause = await done("POST", `/hazards/${hazard.id}/causes`, { statement: `Cause of ${title}` });
    await done("POST", `/hazards/${hazard.id}/causes/${cause.id}/review`, { status: "REVIEWED_ACCEPTED" });
    return { hazardId: hazard.id as string, causeId: cause.id as string };
  }
  async function approval(label: string): Promise<string> {
    const { hazardId, causeId } = await newHazard(label);
    const control = await done("POST", "/controls", {
      hazardId, causeId, scope: label, objective: label, dueDate: "2027-06-01", verificationPlan: { direction: "DECREASE", criteria: 10 }
    });
    await done("POST", `/controls/${control.id}/approve`, {}, { "if-match": "1" });
    return (await withTenant(tenantA, (tx) => tx.q("SELECT id FROM approval WHERE intervention_id = $1", [control.id]))).rows[0].id;
  }
  const attemptsFor = async (target: string) =>
    (await withTenant(tenantA, (tx) => tx.q("SELECT id, state FROM action_attempt WHERE target = $1", [target]))).rows;

  const propose = (approvalRef: string, target: string, resourceVersion = 1) =>
    call("POST", "/actions/proposals", { tool: "ticket_notification", target, params: { message: target }, resourceVersion, approvalRef });
  const dispatch = (p: any) => call("POST", `/actions/${p.attempt.id}/dispatch`, { params: { message: p.attempt.target }, grantToken: p.grantToken });
  async function send(approvalRef: string, target: string, resourceVersion = 1) {
    const proposal = await propose(approvalRef, target, resourceVersion);
    assert.strictEqual(proposal.status, 201, JSON.stringify(proposal.body));
    const result = proposal.body.attempt.state === "PENDING" ? (await dispatch(proposal.body)).body : proposal.body.attempt;
    return { id: proposal.body.attempt.id as string, state: result.state as string };
  }

  // Replaces the ticket tool with the real HTTP adapter pointed at a local provider
  async function withTicketEndpoint(url: string, fn: () => Promise<void>) {
    const original = toolProviders["ticket_notification"]!;
    toolProviders["ticket_notification"] = new HttpActionProvider({ tool: "ticket_notification", endpointUrl: url });
    try {
      await fn();
    } finally {
      toolProviders["ticket_notification"] = original;
    }
  }

  // ---- Kill switches and budget ----

  const flip = (scope: string, active: boolean) => call("POST", "/ops/kill-switches", { scope, active, reason: "Integrity suite drill" }, support);

  await check("A kill switch named as the admin screen names it stops that AI feature", async () => {
    assert.strictEqual((await flip("use_case:EXPLAIN_RELEASE", true)).status, 200);
    try {
      assert.strictEqual((await explain()).status, 503);
    } finally {
      await flip("use_case:EXPLAIN_RELEASE", false);
    }
    assert.strictEqual((await explain()).status, 200);
  });

  await check("A kill switch that would stop nothing is refused", async () => {
    for (const scope of ["use_case:draft-control", "tool:calendar_adjust", "everything"]) {
      assert.strictEqual((await flip(scope, true)).status, 400, scope);
    }
  });

  await check("A kill switch stops applying when its expiry passes", async () => {
    const set = (active: boolean, expiresAt: Date | null) =>
      withPlatformAdmin((tx) => tx.q(
        `INSERT INTO ai_kill_switch (scope, active, changed_by, changed_at, reason, expires_at) VALUES ('use_case:explain_release', $1, 'suite', now(), 'drill', $2)
         ON CONFLICT (scope) DO UPDATE SET active = EXCLUDED.active, changed_at = EXCLUDED.changed_at, expires_at = EXCLUDED.expires_at`,
        [active, expiresAt?.toISOString() ?? null]
      ));
    try {
      await set(true, new Date(Date.now() + 3_600_000));
      assert.strictEqual((await explain()).status, 503);
      await set(true, new Date(Date.now() - 1000));
      assert.strictEqual((await explain()).status, 200);
    } finally {
      await set(false, null);
    }
  });

  await check("The monthly AI budget the platform sets for a tenant is enforced", async () => {
    const cap = (minor: number) =>
      withPlatformAdmin((tx) => tx.q(
        `INSERT INTO tenant_ai_quota_config (tenant_id, monthly_budget_minor, updated_by) VALUES ($1, $2, 'suite')
         ON CONFLICT (tenant_id) DO UPDATE SET monthly_budget_minor = EXCLUDED.monthly_budget_minor`,
        [tenantA, minor]
      ));
    try {
      await cap(0);
      assert.strictEqual((await explain()).status, 429);
    } finally {
      await cap(50_000_000);
    }
  });

  // ---- Model output ----

  await check("A model endpoint that redirects does not get the evidence sent on", async () => {
    const elsewhere = await fakeProvider((res) => res.end("{}"));
    const redirecting = await fakeProvider((res) => { res.writeHead(307, { Location: elsewhere.url }); res.end(); });
    const original = providers["zoiko-mock"]!;
    providers["zoiko-mock"] = new HttpModelProvider({ name: "zoiko-mock", region: "eu-west-2", endpointUrl: redirecting.url, apiKey: "" });
    try {
      assert.ok([403, 503].includes((await explain()).status));
      assert.strictEqual(elsewhere.received.length, 0, "the prompt reached the redirect target");
    } finally {
      providers["zoiko-mock"] = original;
      await elsewhere.close();
      await redirecting.close();
    }
  });

  await check("A percentage that was never released is rejected", async () => {
    for (const claim of ["Boundary intrusion reached 100% in this period.", "Boundary intrusion reached 1 percent.", "Boundary intrusion reached 4000 in this period."]) {
      await withModelClaim(claim, async () => {
        assert.strictEqual((await explain()).body.status, "REJECTED_BY_VALIDATOR", claim);
      });
    }
  });

  await check("Two accepts of one AI draft create one record", async () => {
    const { hazardId } = await newHazard("Accept twice");
    const draft = await done("POST", "/ai/explain-release", { releaseId: seedRelease });
    const accept = () => call("POST", `/ai/runs/${draft.id}/accept`, { hazardId, causeStatement: "Accepted draft cause" });
    let both!: Promise<Array<{ status: number }>>;
    await whileLocked("decision_envelope", async () => {
      both = Promise.all([accept(), accept()]);
      await sleep(1500);
    });
    assert.deepStrictEqual((await both).map((r) => r.status).sort(), [200, 409]);
    const causes = await withTenant(tenantA, (tx) => tx.q("SELECT id FROM cause WHERE hazard_id = $1 AND statement = 'Accepted draft cause'", [hazardId]));
    assert.strictEqual(causes.rowCount, 1);
  });

  // ---- External actions ----

  const approved = await approval("Action control");

  await check("A provider error after delivery leaves the outcome unknown, not failed", async () => {
    for (const [label, answer] of [
      ["gateway-error", (res: http.ServerResponse) => { res.writeHead(502); res.end(); }],
      ["dropped-connection", (res: http.ServerResponse) => res.destroy()]
    ] as const) {
      const provider = await fakeProvider(answer);
      try {
        await withTicketEndpoint(provider.url, async () => {
          const target = `${label}-${run}`;
          const first = await send(approved, target);
          assert.strictEqual(first.state, "UNKNOWN_OUTCOME", label);
          await send(approved, target);
          assert.strictEqual(provider.received.length, 1, `${label}: the provider received it twice`);
        });
      } finally {
        await provider.close();
      }
    }
  });

  await check("An action the provider certainly did not receive can be proposed again", async () => {
    const rejecting = await fakeProvider((res) => { res.writeHead(400); res.end(); });
    const gone = await fakeProvider((res) => res.end());
    await gone.close();
    try {
      for (const [label, url] of [["rejected", rejecting.url], ["unreachable", gone.url]] as const) {
        await withTicketEndpoint(url, async () => {
          const target = `${label}-${run}`;
          const first = await send(approved, target);
          assert.strictEqual(first.state, "FAILED", label);
          assert.notStrictEqual((await propose(approved, target)).body.attempt.id, first.id, label);
        });
      }
    } finally {
      await rejecting.close();
    }
  });

  await check("Changing the client's resource version does not send the same action again", async () => {
    const target = `version-${run}`;
    const first = await send(approved, target, 1);
    const second = await send(approved, target, 2);
    assert.strictEqual(second.id, first.id);
    assert.strictEqual((await attemptsFor(target)).length, 1);
  });

  await check("Another control's identical notification is still sent", async () => {
    const other = await approval("Second action control");
    const target = `shared-${run}`;
    const first = await send(approved, target);
    const second = await send(other, target);
    assert.notStrictEqual(second.id, first.id, "the second control was answered with the first one's attempt");
    assert.strictEqual(second.state, "SUCCEEDED");
  });

  await check("Two identical proposals at once give one attempt", async () => {
    const target = `race-${run}`;
    let both!: Promise<Array<{ status: number }>>;
    await whileLocked("action_attempt", async () => {
      both = Promise.all([propose(approved, target), propose(approved, target)]);
      await sleep(1500);
    });
    assert.deepStrictEqual((await both).map((r) => r.status), [201, 201]);
    assert.strictEqual((await attemptsFor(target)).length, 1);
  });

  await check("Proposing, sending and reconciling an action are all audited", async () => {
    const silent = await fakeProvider((res) => { res.writeHead(504); res.end(); });
    let id = "";
    try {
      await withTicketEndpoint(silent.url, async () => { id = (await send(approved, `audited-${run}`)).id; });
    } finally {
      await silent.close();
    }
    await done("POST", `/actions/${id}/reconcile`, {});
    const rows = await withTenant(tenantA, (tx) => tx.q("SELECT command FROM audit_event WHERE resource_id = $1", [id]));
    assert.deepStrictEqual([...new Set(rows.rows.map((r: any) => r.command))].sort(), ["action.dispatch", "action.propose", "action.reconcile"]);
  });

  await check("The action list shows the newest first", async () => {
    const newest = await send(approved, `newest-${run}`);
    const list = await done("GET", "/actions?limit=1");
    assert.strictEqual(list.items[0].id, newest.id);
  });

  server.close();
  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Suite crashed:", err);
  process.exit(1);
});
