// backend/tools/smoke.ts
// Post-deployment smoke verification against a live BASE_URL.
// Usage: BASE_URL=https://staging.abate.example npm --prefix backend run smoke

import assert from "node:assert";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";

const BASE_URL = (process.env.BASE_URL || process.argv[2] || "http://127.0.0.1:5000").replace(/\/+$/, "");
const EXPECT_HARDENED = process.env.SMOKE_EXPECT_HARDENED === "1";

async function req(
  method: string,
  path: string,
  opts: { token?: string; idempotencyKey?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
    ...(opts.headers || {})
  };
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, body: json };
}

async function runCheck(name: string, fn: () => Promise<void>) {
  await fn();
  console.log(`  \x1b[32m✔\x1b[0m ${name}`);
}

async function main() {
  console.log(`\x1b[36m=== Abate Smoke Suite (${BASE_URL}) ===\x1b[0m`);

  await runCheck("GET /api/health returns 200", async () => {
    const r = await req("GET", "/api/health");
    assert.strictEqual(r.status, 200, `Expected 200 from /api/health, got ${r.status}`);
  });

  await runCheck("GET /api/v2/contracts/openapi.json returns 200 with OpenAPI 3.1 spec", async () => {
    const r = await req("GET", "/api/v2/contracts/openapi.json");
    assert.strictEqual(r.status, 200);
    assert.ok(r.body?.openapi && r.body?.paths, "Expected OpenAPI spec payload");
  });

  await runCheck("GET /api/v2/legal/documents returns 200", async () => {
    const r = await req("GET", "/api/v2/legal/documents");
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.body?.documents), "Expected legal documents array");
  });

  let token = process.env.SMOKE_BEARER_TOKEN || "";
  if (!token) {
    const devRes = await req("POST", "/api/v2/auth/token", {
      body: {
        tenantId: GOLDEN_01.tenantA.id,
        subject: "auth0|user-tenant-a-risk-owner",
        role: "EMPLOYER_ADMIN"
      }
    });
    if (EXPECT_HARDENED) {
      await runCheck("Hardened env disables /api/v2/auth/token (404)", async () => {
        assert.strictEqual(devRes.status, 404, `Expected 404 in hardened env, got ${devRes.status}`);
      });
      await runCheck("Hardened env disables /api/v2/auth/support-token and /super-admin-token (404)", async () => {
        const supRes = await req("POST", "/api/v2/auth/support-token", { body: { operator: "smoke-probe" } });
        assert.strictEqual(supRes.status, 404, `Expected 404 for /support-token, got ${supRes.status}`);
        const admRes = await req("POST", "/api/v2/auth/super-admin-token", { body: { operator: "smoke-probe" } });
        assert.strictEqual(admRes.status, 404, `Expected 404 for /super-admin-token, got ${admRes.status}`);
      });
      await runCheck("Hardened env reports devTokenEnabled=false on /api/v2/auth/oidc/config", async () => {
        const cfgRes = await req("GET", "/api/v2/auth/oidc/config");
        assert.strictEqual(cfgRes.status, 200, `Expected 200 from /oidc/config, got ${cfgRes.status}`);
        assert.strictEqual(cfgRes.body?.devTokenEnabled, false, "Expected devTokenEnabled === false in hardened env");
      });
      console.log("  \x1b[33m[INFO]\x1b[0m Provide SMOKE_BEARER_TOKEN to run authenticated tenant smoke checks.");
      return;
    }
    if (devRes.status === 200 && devRes.body?.token) {
      token = devRes.body.token;
    } else {
      throw new Error(`No SMOKE_BEARER_TOKEN provided and /api/v2/auth/token returned ${devRes.status}`);
    }
  } else if (EXPECT_HARDENED) {
    await runCheck("Hardened env disables /api/v2/auth/token, /support-token, /super-admin-token (404) and devTokenEnabled=false", async () => {
      const devRes = await req("POST", "/api/v2/auth/token", {
        body: {
          tenantId: GOLDEN_01.tenantA.id,
          subject: "auth0|user-tenant-a-risk-owner",
          role: "EMPLOYER_ADMIN"
        }
      });
      assert.strictEqual(devRes.status, 404, `Expected 404 in hardened env, got ${devRes.status}`);
      const supRes = await req("POST", "/api/v2/auth/support-token", { body: { operator: "smoke-probe" } });
      assert.strictEqual(supRes.status, 404, `Expected 404 for /support-token, got ${supRes.status}`);
      const admRes = await req("POST", "/api/v2/auth/super-admin-token", { body: { operator: "smoke-probe" } });
      assert.strictEqual(admRes.status, 404, `Expected 404 for /super-admin-token, got ${admRes.status}`);
      const cfgRes = await req("GET", "/api/v2/auth/oidc/config");
      assert.strictEqual(cfgRes.status, 200, `Expected 200 from /oidc/config, got ${cfgRes.status}`);
      assert.strictEqual(cfgRes.body?.devTokenEnabled, false, "Expected devTokenEnabled === false in hardened env");
    });
  }

  const uniq = crypto.randomUUID().slice(0, 8);
  const idemKey = `smoke-org-${uniq}`;
  const orgBody = { name: `Smoke Org ${uniq}` };

  await runCheck("Missing Idempotency-Key returns 400", async () => {
    const r = await req("POST", "/api/v2/organizations", { token, body: orgBody });
    assert.strictEqual(r.status, 400);
  });

  await runCheck("POST /api/v2/organizations creates (200), replays (200), and detects conflict (409)", async () => {
    const createRes = await req("POST", "/api/v2/organizations", {
      token,
      idempotencyKey: idemKey,
      body: orgBody
    });
    assert.strictEqual(createRes.status, 200, `Expected 200, got ${createRes.status}`);
    assert.ok(createRes.body?.id, "Expected created organization id");

    const replayRes = await req("POST", "/api/v2/organizations", {
      token,
      idempotencyKey: idemKey,
      body: orgBody
    });
    assert.strictEqual(replayRes.status, 200, `Expected 200 on replay, got ${replayRes.status}`);
    assert.strictEqual(replayRes.body?.id, createRes.body.id, "Replay must return identical organization id");

    const conflictRes = await req("POST", "/api/v2/organizations", {
      token,
      idempotencyKey: idemKey,
      body: { name: `Smoke Conflict ${uniq}` }
    });
    assert.strictEqual(conflictRes.status, 409, `Expected 409 on conflict, got ${conflictRes.status}`);
  });

  await runCheck("Foreign / nonexistent organization returns 404 (tenant isolation)", async () => {
    const r = await req("GET", `/api/v2/organizations/${crypto.randomUUID()}`, { token });
    assert.strictEqual(r.status, 404);
  });

  if (process.env.SMOKE_UNONBOARDED_TOKEN) {
    await runCheck("Ingestion refused (403) before onboarding and terms completion", async () => {
      const r = await req("POST", "/api/v2/connectors/zoikotime/batches", {
        token: process.env.SMOKE_UNONBOARDED_TOKEN,
        idempotencyKey: `smoke-ingest-${uniq}`,
        body: { events: [] }
      });
      assert.strictEqual(r.status, 403);
    });
  }

  await runCheck("POST /api/v2/releases/query returns 200 (privacy release read & suppression)", async () => {
    const r = await req("POST", "/api/v2/releases/query", {
      token,
      body: {
        query: { releaseClass: "CLASS_B" },
        customCohortMembers: ["p-1", "p-2", "p-3"]
      }
    });
    assert.strictEqual(r.status, 200, `Expected 200 from /api/v2/releases/query, got ${r.status}`);
    assert.strictEqual(r.body?.code, "NOT_AVAILABLE", "n=3 cohort must be suppressed as NOT_AVAILABLE");
  });

  console.log(`\x1b[32m[SUCCESS] Smoke suite passed against ${BASE_URL}.\x1b[0m`);
}

main().catch((err) => {
  console.error("\x1b[31m[SMOKE FAILED]\x1b[0m", err);
  process.exit(1);
});
