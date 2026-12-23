// backend/tools/test-identity-races.ts
// Identity and governance rules that only a live PostgreSQL can prove: one-time actions under overlapping
// requests, suspension versus pending invitations, and session lifetime across tenant switching.
//
// Overlap is forced, not left to timing: a separate connection holds the row lock while the requests arrive,
// so every one of them is in flight against the same PENDING row.

import assert from "node:assert";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { Client } from "pg";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});
// Set before the app loads its configuration, so ID tokens minted here verify
process.env.OIDC_PUBLIC_KEY_PEM = publicKey;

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
  console.log("\x1b[36m=== Abate Identity Race & Session Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withPlatformAdmin, withTenant } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { createSuperAdminToken } = await import("../src/domains/support/index.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL (row locks and roles). Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2`;

  async function call(method: string, path: string, opts: { token?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.cookie ? { Cookie: opts.cookie } : {}),
        ...opts.headers
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    const body: any = await res.json().catch(() => null);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { status: res.status, body, cookie };
  }

  const tenantA = GOLDEN_01.tenantA.id;
  const owner = "auth0|user-tenant-a-risk-owner";
  const superAdmin = (operator: string) => createSuperAdminToken({ operator, stepUpAt: Math.floor(Date.now() / 1000) });
  const alice = superAdmin("alice.admin@zoikoabate.dev");
  const bob = superAdmin("bob.admin@zoikoabate.dev");
  const carol = superAdmin("carol.admin@zoikoabate.dev");
  const unique = () => crypto.randomUUID().slice(0, 8);

  const idToken = (claims: Record<string, unknown>) =>
    jwt.sign({ amr: ["mfa"], ...claims }, privateKey, {
      algorithm: "RS256",
      issuer: cfg.authIssuer,
      audience: cfg.authAudience,
      expiresIn: 600
    });

  const orgA = await withTenant(tenantA, async (tx) =>
    String((await tx.q("SELECT id FROM organization WHERE tenant_id = $1 ORDER BY id LIMIT 1", [tenantA])).rows[0].id)
  );

  async function tenantInvite(email: string, extra: Record<string, unknown> = {}) {
    const res = await call("POST", "/tenant-admin/invitations", {
      token: createDevToken({ tenantId: tenantA, subject: owner, role: "EMPLOYER_ADMIN" }),
      body: { email, organizationId: orgA, domainRole: "VIEWER", reason: "identity race suite", ...extra }
    });
    assert.ok(res.status < 300, `invitation create failed: ${res.status}`);
    return String(res.body.inviteToken);
  }

  async function newTenantWithInvite() {
    const email = `admin-${unique()}@race.test`;
    const res = await call("POST", "/admin/tenants", {
      token: alice,
      body: { name: `Race Tenant ${unique()}`, firstAdminEmail: email, reason: "identity race suite" }
    });
    assert.ok(res.status < 300, `tenant create failed: ${res.status}`);
    const token = res.body.inviteToken ?? res.body.invite?.inviteToken ?? res.body.bootstrapInvite?.inviteToken;
    assert.ok(token, "expected a bootstrap invite token");
    return { id: String(res.body.id ?? res.body.tenantId ?? res.body.tenant?.id), email, token: String(token) };
  }

  const accept = (inviteToken: string, email: string, extra: Record<string, unknown> = {}) =>
    call("POST", "/auth/invitations/accept", { body: { inviteToken, email, mfaConfirmed: true, ...extra } });

  const tenantState = (id: string) =>
    withPlatformAdmin(async (tx) => String((await tx.q("SELECT state FROM tenant WHERE id = $1", [id])).rows[0].state));

  const inviteClaims = (token: string) => jwt.decode(token) as { inv_id: string; tenant_id: string };

  /** Holds the row lock in its own session while `fire` runs, then releases it so the requests proceed together. */
  async function whileRowLocked<T>(
    target: { table: "tenant_invitation" | "platform_tenant_invite" | "admin_approval_request" | "access_request"; id: string },
    fire: () => Promise<T>
  ): Promise<T> {
    const tenantScoped = target.table === "tenant_invitation";
    const holder = new Client({ connectionString: tenantScoped ? cfg.databaseUrlApp : cfg.databaseUrlPlatformAdmin });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      if (tenantScoped) await holder.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      const locked = await holder.query(`SELECT id FROM ${target.table} WHERE id = $1 FOR UPDATE`, [target.id]);
      assert.strictEqual(locked.rowCount, 1, `could not lock ${target.table}`);
      const pending = fire();
      await new Promise((r) => setTimeout(r, 800));
      await holder.query("COMMIT");
      return await pending;
    } finally {
      await holder.end();
    }
  }

  await check("Pending invitations cannot be accepted, or reactivate the tenant, once it is SUSPENDED or OFFBOARDING", async () => {
    for (const state of ["SUSPENDED", "OFFBOARDING"]) {
      const t = await newTenantWithInvite();
      await withPlatformAdmin((tx) => tx.q("UPDATE tenant SET state = $1 WHERE id = $2", [state, t.id]));
      const res = await accept(t.token, t.email);
      assert.strictEqual(res.status, 409, `${state}: bootstrap invite accept returned ${res.status}`);
      assert.strictEqual(await tenantState(t.id), state, `${state}: tenant state must not change`);
    }

    const email = `member-${unique()}@race.test`;
    const token = await tenantInvite(email);
    await withPlatformAdmin((tx) => tx.q("UPDATE tenant SET state = 'SUSPENDED' WHERE id = $1", [tenantA]));
    try {
      assert.strictEqual((await accept(token, email)).status, 409, "tenant invite must be refused while suspended");
    } finally {
      await withPlatformAdmin((tx) => tx.q("UPDATE tenant SET state = 'ACTIVE' WHERE id = $1", [tenantA]));
    }
  });

  await check("A tenant invitation is single-use when accepts overlap", async () => {
    const email = `overlap-${unique()}@race.test`;
    const token = await tenantInvite(email);
    const results = await whileRowLocked({ table: "tenant_invitation", id: inviteClaims(token).inv_id }, () =>
      Promise.all([1, 2, 3, 4].map((i) => accept(token, email, { externalSubject: `auth0|overlap-${unique()}-${i}` })))
    );
    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409]);
  });

  await check("A bootstrap invitation is single-use when accepts overlap", async () => {
    const t = await newTenantWithInvite();
    const results = await whileRowLocked({ table: "platform_tenant_invite", id: inviteClaims(t.token).inv_id }, () =>
      Promise.all([1, 2, 3].map((i) => accept(t.token, t.email, { externalSubject: `auth0|boot-${unique()}-${i}` })))
    );
    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  });

  await check("A four-eyes approval executes its action once when two approvers overlap", async () => {
    const t = await newTenantWithInvite();
    const version = await withPlatformAdmin(async (tx) => (await tx.q("SELECT version FROM tenant WHERE id = $1", [t.id])).rows[0].version);
    const requested = await call("POST", `/admin/tenants/${t.id}/state`, {
      token: alice,
      body: { state: "SUSPENDED", reason: "identity race suite" },
      headers: { "If-Match": `"${version}"` }
    });
    assert.strictEqual(requested.status, 202);
    const id = String(requested.body.approvalRequest.id);

    const results = await whileRowLocked({ table: "admin_approval_request", id }, () =>
      Promise.all([bob, carol].map((token) => call("POST", `/admin/approvals/${id}/approve`, { token, body: { reason: "overlapping approval" } })))
    );
    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409]);
    const runs = await withPlatformAdmin(async (tx) =>
      (await tx.q("SELECT id FROM platform_audit_event WHERE action = 'tenant.suspend' AND target_id = $1", [t.id])).rows.length
    );
    assert.strictEqual(runs, 1, "suspension must run exactly once");
  });

  await check("An access request provisions one tenant when two approvals overlap", async () => {
    const id = crypto.randomUUID();
    const organisation = `Race Org ${unique()}`;
    await withPlatformAdmin((tx) =>
      tx.q(
        `INSERT INTO access_request (id, full_name, work_email, work_email_hash, organisation_name, job_title, size_band,
           sector_interest, country, region_interest, consent_privacy, consent_contact, no_employee_data_confirmed, status)
         VALUES ($1, 'Race Person', $2, $3, $4, 'Director', '50-249', 'GENERIC', 'UK', 'eu-west-2', true, true, true, 'VERIFIED')`,
        [id, `person-${unique()}@race.test`, crypto.randomUUID(), organisation]
      )
    );
    const results = await whileRowLocked({ table: "access_request", id }, () =>
      Promise.all([alice, bob].map((token) => call("POST", `/admin/access-requests/${id}/approve`, { token, body: { reason: "overlapping approval" } })))
    );
    assert.ok(results.every((r) => r.status < 300), `the second approval replays the first: ${results.map((r) => r.status)}`);
    const tenants = await withPlatformAdmin(async (tx) => (await tx.q("SELECT id FROM tenant WHERE name = $1", [organisation])).rows.length);
    assert.strictEqual(tenants, 1, "one request must create one tenant");
  });

  await check("Switching tenant cannot extend the absolute session lifetime", async () => {
    const login = await call("POST", "/auth/oidc/exchange", { body: { idToken: idToken({ sub: owner, tenant_id: tenantA, role: "RISK_OWNER" }) } });
    assert.strictEqual(login.status, 200);
    const expiry = (sessionId: string) =>
      withTenant(tenantA, async (tx) =>
        new Date((await tx.q("SELECT absolute_expires_at FROM auth_session WHERE id = $1", [sessionId])).rows[0].absolute_expires_at).getTime()
      );
    const original = await expiry(String(login.body.sessionId));
    await new Promise((r) => setTimeout(r, 1100));
    const switched = await call("POST", "/auth/select-tenant", { cookie: login.cookie, body: { tenantId: tenantA } });
    assert.strictEqual(switched.status, 200);
    assert.strictEqual(await expiry(String(switched.body.sessionId)), original);
  });

  await check("An invitation pinned to one subject refuses another subject's ID token", async () => {
    const email = `pinned-${unique()}@race.test`;
    const token = await tenantInvite(email, { externalSubject: `auth0|pinned-${unique()}` });
    const res = await accept(token, email, { idToken: idToken({ sub: "auth0|somebody-else", tenant_id: tenantA, role: "VIEWER" }) });
    assert.strictEqual(res.status, 403);
  });

  /** A new tenant whose invited admin has signed up, plus helpers to act as any of its admins. */
  async function newTenantWithAdmin() {
    const t = await newTenantWithInvite();
    const accepted = await accept(t.token, t.email);
    assert.strictEqual(accepted.status, 200);
    const tokenFor = (subject: string) => createDevToken({ tenantId: t.id, subject, role: "EMPLOYER_ADMIN" });
    const first = { ...(accepted.body as { principalId: string; membershipId: string; subject: string }) };
    const organizationId = await withTenant(t.id, async (tx) => String((await tx.q("SELECT id FROM organization LIMIT 1")).rows[0].id));

    const addAdmin = async (extra: Record<string, unknown> = {}) => {
      const subject = `auth0|second-admin-${unique()}`;
      const res = await call("POST", "/tenant-admin/memberships", {
        token: tokenFor(first.subject),
        body: { externalSubject: subject, organizationId, domainRole: "EMPLOYER_ADMIN", reason: "second admin", ...extra }
      });
      assert.ok(res.status < 300, `add admin failed: ${res.status}`);
      return { subject, principalId: String(res.body.principalId), membershipId: String(res.body.membershipId) };
    };
    const liveAdmins = () =>
      withTenant(t.id, async (tx) =>
        (await tx.q("SELECT id FROM effective_membership WHERE domain_role = 'EMPLOYER_ADMIN' AND (valid_to IS NULL OR valid_to > now())")).rows.length
      );
    const end = (actor: string, membershipId: string) =>
      call("POST", `/tenant-admin/memberships/${membershipId}/end`, { token: tokenFor(actor), body: { reason: "leaving the role" } });
    return { id: t.id, first, tokenFor, addAdmin, liveAdmins, end };
  }

  await check("The only Tenant Admin cannot give up the role, and can once another admin exists", async () => {
    const t = await newTenantWithAdmin();
    assert.strictEqual((await t.end(t.first.subject, t.first.membershipId)).status, 409);
    assert.strictEqual(await t.liveAdmins(), 1);
    await t.addAdmin();
    assert.strictEqual((await t.end(t.first.subject, t.first.membershipId)).status, 200);
    assert.strictEqual(await t.liveAdmins(), 1);
  });

  await check("A time-boxed second admin cannot remove the only open-ended one", async () => {
    const t = await newTenantWithAdmin();
    const temp = await t.addAdmin({ validTo: new Date(Date.now() + 24 * 3600 * 1000).toISOString() });
    assert.strictEqual((await t.end(t.first.subject, t.first.membershipId)).status, 409, "ending the role");
    const deactivated = await call("POST", `/tenant-admin/users/${t.first.principalId}/deactivate`, {
      token: t.tokenFor(temp.subject),
      body: { reason: "deactivating the only permanent admin" }
    });
    assert.strictEqual(deactivated.status, 409, "deactivating the user");
  });

  await check("Two admins removing each other at once leave one behind", async () => {
    const t = await newTenantWithAdmin();
    const second = await t.addAdmin();
    const holder = new Client({ connectionString: cfg.databaseUrlApp });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [t.id]);
      await holder.query("SELECT id FROM effective_membership WHERE id = ANY($1) FOR UPDATE", [[t.first.membershipId, second.membershipId]]);
      const pending = Promise.all([t.end(t.first.subject, second.membershipId), t.end(second.subject, t.first.membershipId)]);
      await new Promise((r) => setTimeout(r, 800));
      await holder.query("COMMIT");
      const statuses = (await pending).map((r) => r.status).sort();
      assert.deepStrictEqual(statuses, [200, 409]);
    } finally {
      await holder.end();
    }
    assert.strictEqual(await t.liveAdmins(), 1);
  });

  server.close();
  console.log(`\n\x1b[32m✔ Identity race & session suite PASSED (${passed} checks).\x1b[0m\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error("\x1b[31m[IDENTITY-RACE ERROR]\x1b[0m", err);
  process.exit(1);
});
