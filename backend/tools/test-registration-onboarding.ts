// backend/tools/test-registration-onboarding.ts
// Full End-to-End Backend & Security Test Suite for Pilot Registration, Email Verification,
// Insert-Only DB Role (`abate_public_intake`), Atomic Idempotent Provisioning,
// Guided 8-Step Onboarding Wizard, Terms/DPA Acceptance, Ingestion Readiness Guard,
// Account Active Sessions, Offboarding Requests, and Finding #1 Real Outcome Definition UUID.

import assert from "node:assert";
import crypto from "node:crypto";
import { expressCall } from "./simulate-30d-http";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { checkPgHealth, withPublicIntake, withPlatformAdmin, withTenant } from "../src/platform/db/with-tenant";
import { sha256Hex } from "../src/platform/canonical";
import {
  resetPublicIntakeRateLimits,
  setPublicIntakeRateLimitsForTest,
  setFailProvisioningHookForTest,
  ONBOARDING_REQUIRED_STEPS
} from "../src/routes/registration";

console.log("\x1b[36m=== Abate Task Runner: test-registration-onboarding (Full Registration & Onboarding Security Suite) ===\x1b[0m\n");

let total = 0;
let passed = 0;

async function runTest(name: string, fn: () => Promise<void> | void) {
  total++;
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err?.stack || err?.message || err}`);
    process.exit(1);
  }
}

async function main() {
  const pgLive = await checkPgHealth();
  await seedTwoTenants({ persistToPostgres: pgLive });
  resetPublicIntakeRateLimits();

  const uniq = crypto.randomUUID().slice(0, 8);
  const workEmail = `pilot-admin-${uniq}@acme-legal.example`;
  const orgName = `Acme Pilot Org ${uniq}`;

  // ---------------------------------------------------------------------------
  // TEST 1: Finding #1 — outcome_definition uses a genuine stored UUID `id`
  // that matches audit_event.resource_id & outbox_event.aggregate_id directly
  // ---------------------------------------------------------------------------
  await runTest("Test 1 (Finding #1): outcome_definition stores a real UUID `id` matching audit_event.resource_id and outbox_event.aggregate_id", async () => {
    const authA = await expressCall("POST", "/api/v2/auth/token", {
      body: { tenantId: GOLDEN_01.tenantA.id, subject: "auth0|user-tenant-a-risk-owner", role: "RISK_OWNER" }
    });
    assert.strictEqual(authA.status, 200);
    const tokenA = authA.body.token;

    await expressCall("POST", "/api/v2/flags", {
      token: tokenA,
      body: { flag: "outcomes_plane_b", enabled: true }
    });

    const outcomeKey = `OUTCOME_REAL_UUID_${uniq.toUpperCase()}`;
    const defRes = await expressCall("POST", "/api/v2/outcomes/definitions", {
      token: tokenA,
      idempotencyKey: `def-uuid-${uniq}`,
      body: {
        outcomeId: outcomeKey,
        version: 1,
        outcomeClass: "PERFORMANCE_OUTCOME",
        family: "WORKLOAD_SUSTAINABILITY",
        purpose: "Verify real UUID linkage between outcome_definition, audit_event, and outbox_event.",
        prohibitedInterpretation: "Cohort work-system indicator only.",
        unit: "percent",
        definition: { numerator: "sustainable", denominator: "total" },
        qualityRules: { minCoverage: 0.8 },
        privacyClass: "B"
      }
    });
    assert.strictEqual(defRes.status, 201);
    assert.match(String(defRes.body.id), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    await withTenant(GOLDEN_01.tenantA.id, async (tx) => {
      const auditRows = (await tx.q("SELECT resource_id, evidence_refs FROM audit_event WHERE tenant_id = $1 AND resource_type = 'outcome_definition'", [GOLDEN_01.tenantA.id])).rows;
      const matched = auditRows.find((r: any) => r.resource_id === defRes.body.id);
      assert.ok(matched, "audit_event.resource_id MUST equal the real stored outcome_definition.id UUID");
      const refs = typeof matched.evidence_refs === "string" ? JSON.parse(matched.evidence_refs) : matched.evidence_refs;
      assert.ok(refs.includes(`outcome_definition/${defRes.body.id}`), "evidenceRefs must include real UUID ref");
      assert.ok(refs.includes(`outcome_key/${outcomeKey}@v1`), "evidenceRefs must preserve readable outcome key");
    });
  });

  // ---------------------------------------------------------------------------
  // TEST 2: Dedicated insert-only DB role (`abate_public_intake`) cannot read access_request
  // ---------------------------------------------------------------------------
  await runTest("Test 2: abate_public_intake is strictly insert-only and cannot SELECT/UPDATE/DELETE access_request or tenant tables", async () => {
    for (const badSql of [
      "SELECT * FROM access_request",
      "SELECT * FROM email_verification_token",
      "SELECT * FROM tenant",
      "UPDATE access_request SET status = 'APPROVED'",
      "DELETE FROM access_request"
    ]) {
      let denied = false;
      try {
        await withPublicIntake(async (tx) => {
          await tx.q(badSql);
        });
      } catch (err: any) {
        denied = err?.code === "42501" || /permission denied/i.test(String(err?.message || ""));
      }
      assert.strictEqual(denied, true, `abate_public_intake MUST fail closed on: ${badSql}`);
    }
  });

  // ---------------------------------------------------------------------------
  // TEST 3: Honeypot refusal, disposable email refusal, unknown workforce field refusal, & rate limiting
  // ---------------------------------------------------------------------------
  await runTest("Test 3: Public intake refuses honeypot, disposable email, workforce fields, and enforces IP/email rate limits (429 + Retry-After)", async () => {
    const basePayload = {
      fullName: "Jordan Quinn",
      workEmail,
      organisationName: orgName,
      jobTitle: "Operations Director",
      sizeBand: "50-249",
      sectorInterest: "LEGAL",
      country: "United Kingdom",
      regionInterest: "eu-west-2",
      consentPrivacy: true,
      consentContact: true,
      noEmployeeDataConfirmed: true
    };

    // (a) Honeypot filled -> 400 VALIDATION
    const hpRes = await expressCall("POST", "/api/v2/public/access-requests", {
      body: { ...basePayload, website: "https://bot-spam.example" }
    });
    assert.strictEqual(hpRes.status, 400);

    // (b) Disposable email -> 400 VALIDATION
    const dispRes = await expressCall("POST", "/api/v2/public/access-requests", {
      body: { ...basePayload, workEmail: "bot@mailinator.com" }
    });
    assert.strictEqual(dispRes.status, 400);

    // (c) Unknown workforce field -> 400 VALIDATION (.strict())
    const wfRes = await expressCall("POST", "/api/v2/public/access-requests", {
      body: { ...basePayload, employeeNames: ["Alice Smith"] }
    });
    assert.strictEqual(wfRes.status, 400);

    // (d) Rate limit by email -> 429 + Retry-After
    setPublicIntakeRateLimitsForTest({ ipPerWindow: 20, emailPerWindow: 2, windowMs: 60_000 });
    const rlEmail = `ratelimit-${uniq}@acme.example`;
    const r1 = await expressCall("POST", "/api/v2/public/access-requests", { body: { ...basePayload, workEmail: rlEmail } });
    const r2 = await expressCall("POST", "/api/v2/public/access-requests", { body: { ...basePayload, workEmail: rlEmail } });
    const r3 = await expressCall("POST", "/api/v2/public/access-requests", { body: { ...basePayload, workEmail: rlEmail } });
    assert.strictEqual(r1.status, 202);
    assert.strictEqual(r2.status, 202);
    assert.strictEqual(r3.status, 429);
    assert.ok(r3.headers["retry-after"], "429 response must include Retry-After header");
    resetPublicIntakeRateLimits();
  });

  // ---------------------------------------------------------------------------
  // TEST 4: Identical 202 response for unknown vs known email (zero account enumeration)
  // ---------------------------------------------------------------------------
  let verificationToken = "";
  await runTest("Test 4: Known and unknown emails return identical 202 body without enumeration, and token is hashed at rest", async () => {
    const payloadA = {
      fullName: "Jordan Quinn",
      workEmail,
      organisationName: orgName,
      jobTitle: "Operations Director",
      sizeBand: "50-249",
      sectorInterest: "LEGAL",
      country: "United Kingdom",
      regionInterest: "eu-west-2",
      consentPrivacy: true,
      consentContact: true,
      noEmployeeDataConfirmed: true
    };
    const resNew = await expressCall("POST", "/api/v2/public/access-requests", {
      headers: { "x-abate-test-echo-token": "1" },
      idempotencyKey: `ar-new-${uniq}`,
      body: payloadA
    });
    assert.strictEqual(resNew.status, 202);
    verificationToken = String(resNew.headers["x-abate-dev-verify-token"] || "");
    assert.ok(verificationToken.length >= 20, "Test verification token should be captured for confirm step");

    // Second submission for same (now known) email returns identical body shape & message
    const resKnown = await expressCall("POST", "/api/v2/public/access-requests", {
      idempotencyKey: `ar-known-${uniq}`,
      body: payloadA
    });
    assert.strictEqual(resKnown.status, 202);
    assert.strictEqual(resNew.body.accepted, resKnown.body.accepted);
    assert.strictEqual(resNew.body.nextStep, resKnown.body.nextStep);
    assert.strictEqual(resNew.body.message, resKnown.body.message);
    assert.strictEqual(resNew.body.id, undefined, "Public 202 response must not expose internal access_request id");

    // Verify token is stored strictly as SHA-256 hash in email_verification_token (never plaintext)
    const expectedHash = sha256Hex(verificationToken);
    await withPlatformAdmin(async (tx) => {
      const tokRes = await tx.q("SELECT token_hash FROM email_verification_token WHERE token_hash = $1", [expectedHash]);
      assert.strictEqual(tokRes.rowCount, 1);
      assert.notStrictEqual(tokRes.rows[0].token_hash, verificationToken);
    });
  });

  // ---------------------------------------------------------------------------
  // TEST 5: Verification confirm succeeds once, refuses replay, tampered & expired tokens
  // ---------------------------------------------------------------------------
  await runTest("Test 5: Email verification confirms once, refuses tampered, replayed, and expired tokens", async () => {
    // Tampered token rejected
    const badRes = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: "tampered_invalid_verification_token_1234567890" }
    });
    assert.strictEqual(badRes.status, 400);

    // Valid token confirms cleanly
    const okRes = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: verificationToken }
    });
    assert.strictEqual(okRes.status, 200);
    assert.strictEqual(okRes.body.verified, true);
    assert.strictEqual(okRes.body.status, "VERIFIED");

    // Replayed token refused with 409
    const replayRes = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: verificationToken }
    });
    assert.strictEqual(replayRes.status, 409);

    // Expired token refused with 409
    const expRaw = crypto.randomBytes(32).toString("base64url");
    const expHash = sha256Hex(expRaw);
    await withPlatformAdmin(async (tx) => {
      const arList = (await tx.q("SELECT id FROM access_request WHERE status = $1", ["VERIFIED"])).rows;
      assert.ok(arList.length > 0);
      await tx.q(
        `INSERT INTO email_verification_token (id, access_request_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
        [crypto.randomUUID(), arList[0].id, expHash, new Date(Date.now() - 60_000).toISOString()]
      );
    });
    const expRes = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: expRaw }
    });
    assert.strictEqual(expRes.status, 409);
  });

  // ---------------------------------------------------------------------------
  // TEST 6 & 7: Atomic provisioning rollback + Idempotent single-tenant retry + zero platform-admin membership
  // ---------------------------------------------------------------------------
  const adminTokRes = await expressCall("POST", "/api/v2/auth/super-admin-token", {
    body: { operator: "superadmin@zoikoabate.dev", stepUp: true }
  });
  assert.strictEqual(adminTokRes.status, 200);
  const adminToken = adminTokRes.body.token;
  const adminCsrf = adminTokRes.body.csrfToken;

  const listRes = await expressCall("GET", "/api/v2/admin/access-requests?status=VERIFIED", {
    token: adminToken
  });
  assert.strictEqual(listRes.status, 200);
  const verifiedAr = listRes.body.items.find((i: any) => i.organisationName === orgName);
  assert.ok(verifiedAr, "Verified access request must appear in Super Admin review queue");

  await runTest("Test 6: Atomic provisioning rollback leaves zero half-created tenant when interrupted mid-transaction", async () => {
    const beforeCount = await withPlatformAdmin(async (tx) => (await tx.q("SELECT id FROM tenant")).rowCount ?? 0);
    setFailProvisioningHookForTest(() => {
      throw new Error("Simulated mid-provisioning crash");
    });
    const crashRes = await expressCall("POST", `/api/v2/admin/access-requests/${verifiedAr.id}/approve`, {
      token: adminToken,
      headers: { "x-csrf-token": adminCsrf },
      idempotencyKey: `approve-crash-${uniq}`,
      body: { reason: "Testing atomic rollback on crash" }
    });
    setFailProvisioningHookForTest(null);
    assert.strictEqual(crashRes.status, 500);

    const afterCount = await withPlatformAdmin(async (tx) => (await tx.q("SELECT id FROM tenant")).rowCount ?? 0);
    assert.strictEqual(afterCount, beforeCount, "Mid-transaction crash MUST roll back cleanly with zero half-created tenant");
  });

  let provisionedTenantId = "";
  let firstAdminInviteToken = "";
  await runTest("Test 7: Idempotent approve retry creates exactly one tenant and never adds platform admin as tenant member", async () => {
    const idemKey = `approve-ok-${uniq}`;
    const app1 = await expressCall("POST", `/api/v2/admin/access-requests/${verifiedAr.id}/approve`, {
      token: adminToken,
      headers: { "x-csrf-token": adminCsrf },
      idempotencyKey: idemKey,
      body: { reason: "Approved scoped UK legal pilot after verification" }
    });
    assert.strictEqual(app1.status, 201);
    assert.strictEqual(app1.body.replayed, false);
    provisionedTenantId = app1.body.tenantId;
    firstAdminInviteToken = app1.body.bootstrapInvite.inviteToken;
    assert.ok(provisionedTenantId && firstAdminInviteToken);

    // Retry with same Idempotency-Key returns same tenantId and creates no second tenant
    const app2 = await expressCall("POST", `/api/v2/admin/access-requests/${verifiedAr.id}/approve`, {
      token: adminToken,
      headers: { "x-csrf-token": adminCsrf },
      idempotencyKey: idemKey,
      body: { reason: "Approved scoped UK legal pilot after verification" }
    });
    assert.strictEqual(app2.status, 200);
    assert.strictEqual(app2.body.replayed, true);
    assert.strictEqual(app2.body.tenantId, provisionedTenantId);

    // Platform admin must NEVER be a member of the customer tenant
    await withPlatformAdmin(async (tx) => {
      const pRes = await tx.q("SELECT external_subject FROM principal WHERE tenant_id = $1", [provisionedTenantId]);
      assert.strictEqual(
        pRes.rows.some((r: any) => String(r.external_subject).includes("superadmin")),
        false,
        "Platform admin MUST NEVER become a member of a provisioned customer tenant"
      );
    });
  });

  // ---------------------------------------------------------------------------
  // TEST 8: Public invitation accept enforces MFA, single-use, and activates first EMPLOYER_ADMIN
  // ---------------------------------------------------------------------------
  let firstAdminSessionId = "";
  await runTest("Test 8: POST /api/v2/public/invitations/accept requires MFA, rejects replay, and activates EMPLOYER_ADMIN", async () => {
    const noMfa = await expressCall("POST", "/api/v2/public/invitations/accept", {
      body: { inviteToken: firstAdminInviteToken, email: workEmail, mfaConfirmed: false }
    });
    assert.strictEqual(noMfa.status, 401);

    const accepted = await expressCall("POST", "/api/v2/public/invitations/accept", {
      body: { inviteToken: firstAdminInviteToken, email: workEmail, mfaConfirmed: true }
    });
    assert.strictEqual(accepted.status, 200);
    assert.strictEqual(accepted.body.domainRole, "EMPLOYER_ADMIN");
    assert.strictEqual(accepted.body.tenantId, provisionedTenantId);
    firstAdminSessionId = accepted.body.sessionId;

    // Replay refused
    const replay = await expressCall("POST", "/api/v2/public/invitations/accept", {
      body: { inviteToken: firstAdminInviteToken, email: workEmail, mfaConfirmed: true }
    });
    assert.strictEqual(replay.status, 409);
  });

  // ---------------------------------------------------------------------------
  // TEST 9: Ingestion refused until 8-step onboarding AND Terms/DPA/Privacy Notice are accepted
  // ---------------------------------------------------------------------------
  const tenantAdminTokRes = await expressCall("POST", "/api/v2/auth/token", {
    body: { tenantId: provisionedTenantId, subject: workEmail, role: "EMPLOYER_ADMIN" }
  });
  assert.strictEqual(tenantAdminTokRes.status, 200);
  const tenantAdminToken = tenantAdminTokRes.body.token;

  await runTest("Test 9: Connector ingestion is refused (403) until onboarding is complete and all 3 legal documents are accepted", async () => {
    // Seed a source contract + connection for the freshly provisioned tenant
    const contractId = crypto.randomUUID();
    await withTenant(provisionedTenantId, async (tx) => {
      await tx.q(
        `INSERT INTO source_contract (id, tenant_id, source, version, contract_hash, status) VALUES ($1, $2, $3, $4, $5, $6)`,
        [contractId, provisionedTenantId, "ZoikoTime", "v1.0", "sha256-pilot-contract", "ACTIVE"]
      );
    });
    const connRes = await expressCall("POST", "/api/v2/connections", {
      token: tenantAdminToken,
      idempotencyKey: `conn-new-${uniq}`,
      body: { source: "ZoikoTime", contractId, expectedCadenceSeconds: 3600 }
    });
    assert.ok(connRes.status === 200 || connRes.status === 201, `Expected 200/201 for connection creation, got ${connRes.status}`);
    const connId = connRes.body.id;

    // Attempt ingestion BEFORE onboarding & terms acceptance -> MUST FAIL 403
    const blockedIngest = await expressCall("POST", "/api/v2/connectors/zoikotime/batches", {
      token: tenantAdminToken,
      idempotencyKey: `batch-blocked-${uniq}`,
      body: {
        connectionId: connId,
        batchId: `batch-blocked-${uniq}`,
        items: [{
          recordId: `rec-1-${uniq}`,
          revision: 1,
          subjectRef: "emp-pilot-01",
          startUtc: "2026-03-02T09:00:00Z",
          endUtc: "2026-03-02T17:00:00Z",
          workTz: "Europe/London",
          kind: "WORK"
        }]
      }
    });
    assert.strictEqual(blockedIngest.status, 403, "Ingestion MUST be refused before onboarding and terms acceptance");

    // Attempt completing onboarding before steps & terms -> 409 CONFLICT
    const earlyComplete = await expressCall("POST", "/api/v2/tenant-admin/onboarding/complete", {
      token: tenantAdminToken,
      idempotencyKey: `ob-early-${uniq}`,
      body: {}
    });
    assert.strictEqual(earlyComplete.status, 409);

    // Save all 8 onboarding steps
    const allSteps: Record<string, boolean> = {};
    for (const s of ONBOARDING_REQUIRED_STEPS) allSteps[s] = true;
    const saveRes = await expressCall("PUT", "/api/v2/tenant-admin/onboarding", {
      token: tenantAdminToken,
      idempotencyKey: `ob-save-all-${uniq}`,
      body: { currentStep: 8, stepsCompleted: allSteps }
    });
    assert.strictEqual(saveRes.status, 200);

    // Still refuses complete until all 3 legal documents are accepted
    const noTermsComplete = await expressCall("POST", "/api/v2/tenant-admin/onboarding/complete", {
      token: tenantAdminToken,
      idempotencyKey: `ob-noterms-${uniq}`,
      body: {}
    });
    assert.strictEqual(noTermsComplete.status, 409);

    // Fetch legal documents and accept all 3 (TERMS_OF_SERVICE, DPA, PRIVACY_NOTICE)
    const docsRes = await expressCall("GET", "/api/v2/legal/documents");
    assert.strictEqual(docsRes.status, 200);
    assert.ok(docsRes.body.documents.length >= 3);
    for (const doc of docsRes.body.documents) {
      const accRes = await expressCall("POST", "/api/v2/tenant-admin/terms-acceptance", {
        token: tenantAdminToken,
        idempotencyKey: `acc-${doc.docType}-${uniq}`,
        body: { termsVersionId: doc.id }
      });
      assert.strictEqual(accRes.status, 201);
    }

    // Complete onboarding -> 200 OK + ingestionUnlocked: true
    const doneRes = await expressCall("POST", "/api/v2/tenant-admin/onboarding/complete", {
      token: tenantAdminToken,
      idempotencyKey: `ob-done-${uniq}`,
      body: {}
    });
    assert.strictEqual(doneRes.status, 200);
    assert.strictEqual(doneRes.body.ingestionUnlocked, true);

    // Now ingestion succeeds!
    const okIngest = await expressCall("POST", "/api/v2/connectors/zoikotime/batches", {
      token: tenantAdminToken,
      idempotencyKey: `batch-ok-${uniq}`,
      body: {
        connectionId: connId,
        batchId: `batch-ok-${uniq}`,
        items: [{
          recordId: `rec-ok-1-${uniq}`,
          revision: 1,
          subjectRef: "emp-pilot-01",
          startUtc: "2026-03-02T09:00:00Z",
          endUtc: "2026-03-02T17:00:00Z",
          workTz: "Europe/London",
          kind: "WORK"
        }]
      }
    });
    assert.ok(okIngest.status === 200 || okIngest.status === 201, `Ingestion MUST succeed once onboarding and Terms/DPA are completed, got ${okIngest.status}`);
    assert.strictEqual(okIngest.body.accepted, 1);
  });

  // ---------------------------------------------------------------------------
  // TEST 10: Account Active Sessions + Revoke & Tenant Offboarding Request
  // ---------------------------------------------------------------------------
  await runTest("Test 10: Account active sessions list/revoke and Tenant Offboarding Request route cleanly", async () => {
    const sessRes = await expressCall("GET", "/api/v2/account/sessions", { token: tenantAdminToken });
    assert.strictEqual(sessRes.status, 200);
    assert.ok(sessRes.body.sessions.some((s: any) => s.id === firstAdminSessionId));

    const revRes = await expressCall("POST", `/api/v2/account/sessions/${firstAdminSessionId}/revoke`, {
      token: tenantAdminToken,
      body: {}
    });
    assert.strictEqual(revRes.status, 200);
    assert.strictEqual(revRes.body.revoked, true);
    await withTenant(provisionedTenantId, async (tx) => {
      const audit = (await tx.q("SELECT command, resource_id FROM audit_event WHERE tenant_id = $1 AND command = 'account.session.revoke'", [provisionedTenantId])).rows;
      assert.ok(audit.some((a: any) => a.resource_id === firstAdminSessionId), "Self-service session revoke must leave an audit_event");
    });

    const offRes = await expressCall("POST", "/api/v2/tenant-admin/offboarding-requests", {
      token: tenantAdminToken,
      idempotencyKey: `offboard-${uniq}`,
      body: { reason: "Pilot evaluation period concluded; initiating governed offboarding." }
    });
    assert.strictEqual(offRes.status, 201);
    assert.strictEqual(offRes.body.workflow, "RETENTION_LEGAL_HOLD_TOMBSTONE");
    assert.strictEqual(offRes.body.status, "REQUESTED");
  });


  // ---------------------------------------------------------------------------
  // TEST 11: Access-request state machine — a late verification click cannot revive a reviewed request, and an
  // unverified email can never be approved (even via INFO_REQUESTED)
  // ---------------------------------------------------------------------------
  await runTest("Test 11: Verification cannot revive REJECTED requests; approval requires a verified email", async () => {
    const mk = async (tag: string) => {
      const org = `State Machine ${tag} ${uniq}`;
      const r = await expressCall("POST", "/api/v2/public/access-requests", {
        headers: { "x-abate-test-echo-token": "1" },
        idempotencyKey: `ar-sm-${tag}-${uniq}`,
        body: {
          fullName: "Casey Morgan",
          workEmail: `sm-${tag}-${uniq}@acme-legal.example`,
          organisationName: org,
          jobTitle: "Operations Director",
          sizeBand: "50-249",
          sectorInterest: "LEGAL",
          country: "United Kingdom",
          regionInterest: "eu-west-2",
          consentPrivacy: true,
          consentContact: true,
          noEmployeeDataConfirmed: true
        }
      });
      assert.strictEqual(r.status, 202);
      const token = String(r.headers["x-abate-dev-verify-token"] || "");
      assert.ok(token.length >= 20);
      const list = await expressCall("GET", "/api/v2/admin/access-requests", { token: adminToken });
      const item = list.body.items.find((i: any) => i.organisationName === org);
      assert.ok(item, "request must be listed for review");
      return { token, id: String(item.id) };
    };
    const act = (id: string, action: string, key: string, body: object) =>
      expressCall("POST", `/api/v2/admin/access-requests/${id}/${action}`, {
        token: adminToken,
        headers: { "x-csrf-token": adminCsrf },
        idempotencyKey: key,
        body
      });
    const statusOf = async (id: string) =>
      (await expressCall("GET", `/api/v2/admin/access-requests/${id}`, { token: adminToken })).body.status;

    // (a) INFO_REQUESTED on a never-verified request must not be approvable
    const a = await mk("a");
    assert.strictEqual((await act(a.id, "request-info", `ri-${uniq}`, { reason: "Please confirm your organisation" })).status, 200);
    const approveUnverified = await act(a.id, "approve", `ap-a-${uniq}`, { reason: "Trying to approve an unverified email" });
    assert.strictEqual(approveUnverified.status, 409, "Approval must require a verified email");
    assert.strictEqual(await statusOf(a.id), "INFO_REQUESTED");

    // (b) Rejected request stays REJECTED when the (still valid) verification link is used afterwards
    const b = await mk("b");
    assert.strictEqual((await act(b.id, "reject", `rj-${uniq}`, { reason: "Not an eligible organisation" })).status, 200);
    const late = await expressCall("POST", "/api/v2/public/email-verification/confirm", { body: { token: b.token } });
    assert.strictEqual(late.status, 200);
    assert.strictEqual(late.body.status, "REJECTED", "Verification response must not claim a rejected request is VERIFIED");
    assert.strictEqual(await statusOf(b.id), "REJECTED", "A late verification click must not revive a rejected request");
    const approveRejected = await act(b.id, "approve", `ap-b-${uniq}`, { reason: "Approving a rejected request" });
    assert.strictEqual(approveRejected.status, 409);

    // (c) Normal path still works: verify then approve
    const c = await mk("c");
    const ok = await expressCall("POST", "/api/v2/public/email-verification/confirm", { body: { token: c.token } });
    assert.strictEqual(ok.body.status, "VERIFIED");
    assert.strictEqual((await act(c.id, "approve", `ap-c-${uniq}`, { reason: "Verified and eligible pilot customer" })).status, 201);
  });

  assert.strictEqual(passed, total);
  console.log(`\n\x1b[32m[SUCCESS] All ${passed}/${total} Registration & Onboarding Security tests PASSED.\x1b[0m\n`);
}

main().catch((err) => {
  console.error("\x1b[31m[REGISTRATION SUITE FAILED]\x1b[0m", err);
  process.exit(1);
});
