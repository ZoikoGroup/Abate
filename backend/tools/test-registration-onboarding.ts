// backend/tools/test-registration-onboarding.ts
// Full End-to-End Backend & Security Test Suite for Pilot Registration, Email Verification,
// Insert-Only DB Role (`abate_public_intake`), Atomic Idempotent Provisioning,
// Guided 8-Step Onboarding Wizard, Terms/DPA Acceptance, Ingestion Readiness Guard,
// Account Active Sessions, Offboarding Requests, and Finding #1 Real Outcome Definition UUID.

import assert from "node:assert";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { expressCall } from "./simulate-30d-http";
import { app } from "../src/index";
import { setFeatureFlag } from "../src/domains/performance";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { checkPgHealth, withPublicIntake, withPlatformAdmin, withTenant } from "../src/platform/db/with-tenant";
import { sha256Hex } from "../src/platform/canonical";
import { buildConfig, isDevTokenEnabled, isHardenedEnv, loadConfig, resetConfigCache, validateRuntimeConfig } from "../src/platform/config";
import { resetOidcKeyCache } from "../src/platform/oidc";
import { SUPER_ADMIN_SCOPE } from "../src/domains/support";
import {
  resetPublicIntakeRateLimits,
  setPublicIntakeRateLimitsForTest,
  setVerifyAttemptLimitsForTest,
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
  // Ensure X-Abate-Dev-Verify-Token test echo is enabled for Tests 1-11 (Test 12 explicitly verifies local/staging suppression)
  process.env.APP_ENV = "test";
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

    await withTenant(GOLDEN_01.tenantA.id, (tx) => setFeatureFlag(tx, "outcomes_plane_b", true, "platform-admin-test", GOLDEN_01.tenantA.id));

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
  // TEST 11: Short-retention prune removes expired unapproved access requests, preserves PROVISIONED
  // ---------------------------------------------------------------------------
  await runTest("Test 11: Short-retention prune removes expired unapproved access requests and tokens while preserving PROVISIONED rows", async () => {
    const expiredArId = crypto.randomUUID();
    const expiredTokId = crypto.randomUUID();
    const pastIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    await withPlatformAdmin(async (tx) => {
      await tx.q(
        `INSERT INTO access_request (
           id, full_name, work_email, work_email_hash, organisation_name, job_title,
           size_band, sector_interest, country, region_interest, message,
           consent_privacy, consent_contact, no_employee_data_confirmed,
           idempotency_key, retain_until
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          expiredArId,
          "Expired Applicant",
          `expired-${uniq}@stale-org.example`,
          sha256Hex(`expired-${uniq}`),
          `Expired Org ${uniq}`,
          "Lead",
          "10-49",
          "GENERIC",
          "United Kingdom",
          "eu-west-2",
          null,
          true,
          true,
          true,
          `exp-idem-${uniq}`,
          pastIso
        ]
      );
      await tx.q(
        `INSERT INTO email_verification_token (id, access_request_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
        [expiredTokId, expiredArId, sha256Hex(`exp-tok-${uniq}`), pastIso]
      );
    });

    const pruneRes = await expressCall("POST", "/api/v2/admin/access-requests/prune", {
      token: adminToken,
      headers: { "x-csrf-token": adminCsrf },
      body: { reason: "Scheduled DPO short-retention sweep of unapproved access requests" }
    });
    assert.strictEqual(pruneRes.status, 200);
    assert.ok(pruneRes.body.prunedRequests >= 1, "Expected expired unapproved request to be pruned");

    await withPlatformAdmin(async (tx) => {
      const deadAr = await tx.q(`SELECT id FROM access_request WHERE id = $1`, [expiredArId]);
      assert.strictEqual(deadAr.rowCount, 0, "Expired unapproved access_request must be deleted");
      const deadTok = await tx.q(`SELECT id FROM email_verification_token WHERE id = $1`, [expiredTokId]);
      assert.strictEqual(deadTok.rowCount, 0, "Verification token for pruned request must be deleted");
      const keptProvisioned = await tx.q(`SELECT id, status FROM access_request WHERE id = $1`, [verifiedAr.id]);
      assert.strictEqual(keptProvisioned.rowCount, 1);
      assert.strictEqual(keptProvisioned.rows[0].status, "PROVISIONED");
    });
  });

  // ---------------------------------------------------------------------------
  // TEST 12: Prompt A #1 — Verification & invitation tokens never leak in HTTP responses outside APP_ENV=test
  // ---------------------------------------------------------------------------
  await runTest("Test 12: Verification and invitation tokens never appear in API responses outside APP_ENV=test", async () => {
    const savedEnvKeys = [
      "APP_ENV",
      "ABATE_DISABLE_DEV_TOKEN",
      "AUTH_SECRET",
      "SUPPORT_AUTH_SECRET",
      "ACTION_GRANT_SECRET",
      "PSEUDONYM_SECRET",
      "OBJECT_STORE_MODE",
      "OBJECT_STORE_ENDPOINT",
      "OBJECT_STORE_ACCESS_KEY",
      "OBJECT_STORE_SECRET_KEY",
      "OIDC_PUBLIC_KEY_PEM",
      "FIXED_CLOCK",
      "DATABASE_URL_MIGRATOR",
      "DATABASE_URL_APP",
      "DATABASE_URL_WORKER",
      "DATABASE_URL_PLATFORM_ADMIN",
      "DATABASE_URL_PUBLIC_INTAKE"
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of savedEnvKeys) savedEnv[k] = process.env[k];

    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const stagingPublicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

    // Restore the exact pre-Test-12 environment (original secrets, DB URLs, OIDC key, clock) so that
    // HS256 dev tokens minted earlier in the suite (signed with the baseline SUPPORT_AUTH_SECRET /
    // AUTH_SECRET) remain verifiable after a previous iteration switched to staging secrets.
    const restoreBaselineEnv = () => {
      for (const k of savedEnvKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
      resetConfigCache();
      resetOidcKeyCache();
    };

    const applyLocalEnv = () => {
      restoreBaselineEnv();
      process.env.APP_ENV = "local";
      delete process.env.ABATE_DISABLE_DEV_TOKEN;
      resetConfigCache();
      resetOidcKeyCache();
    };

    const applyStagingEnv = () => {
      restoreBaselineEnv();
      process.env.APP_ENV = "staging";
      process.env.AUTH_SECRET = "staging_test_auth_secret_32chars_min_alpha";
      process.env.SUPPORT_AUTH_SECRET = "staging_test_support_secret_32chars_min_beta";
      process.env.ACTION_GRANT_SECRET = "staging_test_action_secret_32chars_min_gamma";
      process.env.PSEUDONYM_SECRET = "staging_test_pseudo_secret_32chars_min_delta";
      process.env.OBJECT_STORE_MODE = "s3";
      process.env.OBJECT_STORE_ENDPOINT = "https://s3.eu-west-2.staging-test.abate.internal";
      process.env.OBJECT_STORE_ACCESS_KEY = "staging_test_access_key_1234";
      process.env.OBJECT_STORE_SECRET_KEY = "staging_test_object_secret_32chars_min_eps";
      process.env.OIDC_PUBLIC_KEY_PEM = stagingPublicPem;
      delete process.env.FIXED_CLOCK;
      for (const dbKey of [
        "DATABASE_URL_MIGRATOR",
        "DATABASE_URL_APP",
        "DATABASE_URL_WORKER",
        "DATABASE_URL_PLATFORM_ADMIN",
        "DATABASE_URL_PUBLIC_INTAKE"
      ] as const) {
        const cur = savedEnv[dbKey];
        if (cur && !cur.includes("application_name=")) {
          process.env[dbKey] = `${cur}${cur.includes("?") ? "&" : "?"}application_name=abate_staging_test`;
        }
      }
      resetConfigCache();
      resetOidcKeyCache();
    };

    try {
      const envList = pgLive ? (["local", "staging"] as const) : (["local"] as const);
      for (const nonTestEnv of envList) {
        if (nonTestEnv === "staging") {
          applyStagingEnv();
        } else {
          applyLocalEnv();
        }
        const probeRes = await expressCall("POST", "/api/v2/public/access-requests", {
          idempotencyKey: `nontest-ar-${nonTestEnv}-${uniq}`,
          headers: { "x-abate-test-echo-token": "1", "x-forwarded-for": `198.51.100.${nonTestEnv === "local" ? 50 : 51}` },
          body: {
            fullName: "Non-Test Probe",
            workEmail: `probe-${nonTestEnv}-${uniq}@example-corp.example`,
            organisationName: `Probe Org ${nonTestEnv}`,
            jobTitle: "Security Lead",
            sizeBand: "50-249",
            sectorInterest: "GENERIC",
            country: "United Kingdom",
            regionInterest: "eu-west-2",
            consentPrivacy: true,
            consentContact: true,
            noEmployeeDataConfirmed: true
          }
        });
        assert.strictEqual(probeRes.status, 202);
        assert.strictEqual(
          probeRes.headers["x-abate-dev-verify-token"],
          undefined,
          `X-Abate-Dev-Verify-Token must never be emitted in APP_ENV=${nonTestEnv}`
        );
        assert.strictEqual((probeRes.body as any).verifyToken, undefined);
        assert.strictEqual((probeRes.body as any).verificationToken, undefined);
      }

      // Always verify hardened staging config passes validateRuntimeConfig with 0 errors and disables dev token echo
      const simulatedCiStagingEnv: NodeJS.ProcessEnv = {
        ...process.env,
        APP_ENV: "staging",
        ABATE_REQUIRE_PG: "1",
        AUTH_SECRET: "staging_test_auth_secret_32chars_min_alpha",
        SUPPORT_AUTH_SECRET: "staging_test_support_secret_32chars_min_beta",
        ACTION_GRANT_SECRET: "staging_test_action_secret_32chars_min_gamma",
        PSEUDONYM_SECRET: "staging_test_pseudo_secret_32chars_min_delta",
        OBJECT_STORE_MODE: "s3",
        OBJECT_STORE_ENDPOINT: "https://s3.eu-west-2.staging-test.abate.internal",
        OBJECT_STORE_ACCESS_KEY: "staging_test_access_key_1234",
        OBJECT_STORE_SECRET_KEY: "staging_test_object_secret_32chars_min_eps",
        OIDC_PUBLIC_KEY_PEM: stagingPublicPem,
        FIXED_CLOCK: undefined,
        DATABASE_URL_MIGRATOR: "postgres://abate_migrator:migrator_pw@localhost:5432/abate?application_name=abate_staging_test",
        DATABASE_URL_APP: "postgres://abate_app:app_pw@localhost:5432/abate?application_name=abate_staging_test",
        DATABASE_URL_WORKER: "postgres://abate_worker:worker_pw@localhost:5432/abate?application_name=abate_staging_test",
        DATABASE_URL_PLATFORM_ADMIN: "postgres://abate_platform_admin:platform_admin_pw@localhost:5432/abate?application_name=abate_staging_test",
        DATABASE_URL_PUBLIC_INTAKE: "postgres://abate_public_intake:public_intake_pw@localhost:5432/abate?application_name=abate_staging_test"
      };
      const stagingCfg = buildConfig(simulatedCiStagingEnv);
      assert.deepStrictEqual(validateRuntimeConfig(stagingCfg, simulatedCiStagingEnv), []);
      assert.strictEqual(isHardenedEnv(stagingCfg.appEnv), true);
      assert.strictEqual(isDevTokenEnabled(stagingCfg), false);

      // Verify inviteToken is omitted from HTTP responses outside APP_ENV=test:
      // - "local" (standard non-test dev mode)
      // - "oidc-hardened" (ABATE_DISABLE_DEV_TOKEN=1 with RS256 OIDC, runs in BOTH local memDb and live PG)
      // - "staging" (full APP_ENV=staging with RS256 OIDC on live PG)
      const inviteCheckModes = pgLive
        ? (["local", "staging"] as const)
        : (["local", "oidc-hardened"] as const);
      const provisionedOrgId = await withPlatformAdmin(async (tx) => {
        const orgRow = await tx.q(`SELECT id FROM organization WHERE tenant_id = $1 LIMIT 1`, [provisionedTenantId]);
        return String(orgRow.rows[0]?.id || "");
      });
      assert.ok(provisionedOrgId, "Expected provisioned root organization ID");

      for (const nonTestEnv of inviteCheckModes) {
        let activeAdminToken = adminToken;
        let activeTenantAdminToken = tenantAdminToken;

        if (nonTestEnv === "staging" || nonTestEnv === "oidc-hardened") {
          if (nonTestEnv === "staging") {
            applyStagingEnv();
          } else {
            applyLocalEnv();
            process.env.ABATE_DISABLE_DEV_TOKEN = "1";
            process.env.OIDC_PUBLIC_KEY_PEM = stagingPublicPem;
            resetConfigCache();
            resetOidcKeyCache();
          }

          // Confirm HS256 dev tokens fail closed (401) when dev tokens are disabled
          const devRejected = await expressCall("POST", "/api/v2/admin/tenants", {
            token: adminToken,
            idempotencyKey: `staging-dev-reject-${nonTestEnv}-${uniq}`,
            headers: { "x-csrf-token": adminCsrf },
            body: { name: "Should Reject", region: "eu-west-2", sectorKey: "GENERIC", reason: "Hardened dev token check" }
          });
          assert.strictEqual(devRejected.status, 401, `HS256 dev token must be refused (401) in mode=${nonTestEnv}`);

          const liveCfg = loadConfig();
          const nowSec = Math.floor(Date.now() / 1000);
          activeAdminToken = jwt.sign(
            {
              sub: "alice.oidc@zoikoabate.dev",
              scope: SUPER_ADMIN_SCOPE,
              amr: ["mfa", "hwk"],
              auth_time: nowSec
            },
            privateKey,
            {
              algorithm: "RS256",
              issuer: liveCfg.authIssuer,
              audience: `${liveCfg.authAudience}:support`,
              expiresIn: "15m"
            }
          );
          activeTenantAdminToken = jwt.sign(
            {
              sub: workEmail,
              tenant_id: provisionedTenantId,
              role: "EMPLOYER_ADMIN",
              amr: ["mfa", "hwk"],
              auth_time: nowSec
            },
            privateKey,
            {
              algorithm: "RS256",
              issuer: liveCfg.authIssuer,
              audience: liveCfg.authAudience,
              expiresIn: "15m"
            }
          );
        } else {
          // mode=local: must use baseline secrets, otherwise the HS256 adminToken / tenantAdminToken
          // minted before Test 12 fail verification with 401 "Invalid or expired platform operator token".
          applyLocalEnv();
        }

        const adminCreateTenant = await expressCall("POST", "/api/v2/admin/tenants", {
          token: activeAdminToken,
          idempotencyKey: `nontest-tenant-${nonTestEnv}-${uniq}`,
          headers: { "x-csrf-token": adminCsrf },
          body: {
            name: `Non-Test Token Isolation Org ${nonTestEnv} ${uniq}`,
            region: "eu-west-2",
            sectorKey: "GENERIC",
            firstAdminEmail: `nontest-admin-${nonTestEnv}-${uniq}@example-corp.example`,
            reason: "Verify bootstrap inviteToken is omitted outside APP_ENV=test"
          }
        });
        assert.strictEqual(
          adminCreateTenant.status,
          201,
          `Expected 201 from POST /api/v2/admin/tenants in mode=${nonTestEnv}, got ${adminCreateTenant.status}: ${adminCreateTenant.raw}`
        );
        assert.ok(adminCreateTenant.body.bootstrapInvite, "Expected bootstrapInvite metadata");
        assert.strictEqual(
          adminCreateTenant.body.bootstrapInvite.inviteToken,
          undefined,
          `bootstrapInvite.inviteToken must be omitted in mode=${nonTestEnv}`
        );

        const tenantInviteNonTest = await expressCall("POST", "/api/v2/tenant-admin/invitations", {
          token: activeTenantAdminToken,
          idempotencyKey: `nontest-mem-inv-${nonTestEnv}-${uniq}`,
          body: {
            organizationId: provisionedOrgId,
            email: `nontest-member-${nonTestEnv}-${uniq}@example-corp.example`,
            domainRole: "RISK_OWNER",
            reason: "Verify member inviteToken is omitted outside APP_ENV=test"
          }
        });
        assert.strictEqual(
          tenantInviteNonTest.status,
          201,
          `Expected 201 Created from POST /api/v2/tenant-admin/invitations in mode=${nonTestEnv}, got ${tenantInviteNonTest.status}: ${tenantInviteNonTest.raw}`
        );
        assert.strictEqual(
          tenantInviteNonTest.body.inviteToken,
          undefined,
          `member inviteToken must be omitted in mode=${nonTestEnv}`
        );
      }
      console.log(
        `    [Test 12 mode] pgLive=${pgLive} -> verified HTTP token omission in: ${inviteCheckModes.join(", ")}`
      );
    } finally {
      restoreBaselineEnv();
    }
  });

  // ---------------------------------------------------------------------------
  // TEST 13: Email verification code enforces per-IP and per-request brute-force limits & never logs codes
  // ---------------------------------------------------------------------------
  await runTest("Test 13: Email verification code enforces per-IP and per-request attempt limits (429 + Retry-After) and never logs codes", async () => {
    const capturedLogs: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(" "));
    };
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(" "));
    };

    const prevTrustProxy = app.get("trust proxy");
    try {
      app.set("trust proxy", true);
      setVerifyAttemptLimitsForTest({ ipPerWindow: 3, perRequest: 2, windowMs: 60_000 });

      // (a) Per-IP brute-force limit: 4th guess from same IP returns 429 + Retry-After
      const sameIp = "198.51.100.80";
      for (let i = 1; i <= 3; i++) {
        const badGuess = `brute_force_guess_ip_${i}_${uniq}_padding`;
        const r = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
          headers: { "x-forwarded-for": sameIp },
          body: { token: badGuess }
        });
        assert.strictEqual(r.status, 400, `Attempt ${i} should be 400 before IP cap`);
        assert.strictEqual(
          capturedLogs.some((line) => line.includes(badGuess)),
          false,
          "Verification code guess must never appear in logs"
        );
      }
      const ipLimited = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
        headers: { "x-forwarded-for": sameIp },
        body: { token: `brute_force_guess_ip_4_${uniq}_padding` }
      });
      assert.strictEqual(ipLimited.status, 429, "4th attempt from same IP must return 429 RATE_LIMITED");
      assert.ok(Number(ipLimited.headers["retry-after"]) >= 1, "429 must include Retry-After header");

      // (b) Per-request brute-force limit across distinct IPs: 3rd attempt against same code/request returns 429
      const sharedCode = `shared_target_code_${uniq}_padding_1234`;
      for (let i = 1; i <= 2; i++) {
        const r = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
          headers: { "x-forwarded-for": `198.51.100.${90 + i}` },
          body: { token: sharedCode }
        });
        assert.strictEqual(r.status, 400, `Per-request attempt ${i} should be 400 before per-request cap`);
      }
      const reqLimited = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
        headers: { "x-forwarded-for": "198.51.100.99" },
        body: { token: sharedCode }
      });
      assert.strictEqual(reqLimited.status, 429, "3rd attempt across distinct IPs must hit per-request 429 limit");
      assert.ok(Number(reqLimited.headers["retry-after"]) >= 1, "Per-request 429 must include Retry-After header");
      assert.strictEqual(
        capturedLogs.some((line) => line.includes(sharedCode)),
        false,
        "Verification code must never appear in stdout/stderr logs"
      );
    } finally {
      app.set("trust proxy", prevTrustProxy);
      console.log = origLog;
      console.error = origErr;
      resetPublicIntakeRateLimits();
    }
  });

  // ---------------------------------------------------------------------------
  // TEST 16: Resend email verification rotates code, invalidates prior token, and stays non-enumerating
  // ---------------------------------------------------------------------------
  await runTest("Test 16: POST /api/v2/public/email-verification/resend rotates code and prevents email enumeration", async () => {
    const resendEmail = `resend-${uniq}@enterprise-law.example`;
    const reqRes = await expressCall("POST", "/api/v2/public/access-requests", {
      idempotencyKey: `resend-init-${uniq}`,
      headers: { "x-abate-test-echo-token": "1" },
      body: {
        fullName: "Resend Tester",
        workEmail: resendEmail,
        organisationName: "Resend Legal LLP",
        jobTitle: "Risk Lead",
        sizeBand: "50-249",
        sectorInterest: "LEGAL",
        country: "United Kingdom",
        regionInterest: "eu-west-2",
        consentPrivacy: true,
        consentContact: true,
        noEmployeeDataConfirmed: true
      }
    });
    assert.strictEqual(reqRes.status, 202);
    const firstTok = String(reqRes.headers["x-abate-dev-verify-token"] || "");
    assert.ok(firstTok.length >= 20, "Initial verification token should be issued in test mode");

    // Resend for known pending request -> 202 + rotated token
    const resendKnown = await expressCall("POST", "/api/v2/public/email-verification/resend", {
      headers: { "x-abate-test-echo-token": "1" },
      body: { workEmail: resendEmail }
    });
    assert.strictEqual(resendKnown.status, 202);
    const secondTok = String(resendKnown.headers["x-abate-dev-verify-token"] || "");
    assert.ok(secondTok.length >= 20 && secondTok !== firstTok, "Resend must issue a fresh rotated verification token");

    // Resend for unknown email -> identical 202 message (non-enumerating)
    const resendUnknown = await expressCall("POST", "/api/v2/public/email-verification/resend", {
      body: { workEmail: `unknown-${uniq}@nowhere.example` }
    });
    assert.strictEqual(resendUnknown.status, 202);
    assert.strictEqual(resendUnknown.body.message, resendKnown.body.message);

    // Prior token is now expired/invalidated -> 409 CONFLICT
    const useOld = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: firstTok }
    });
    assert.strictEqual(useOld.status, 409, "Rotated-out prior verification token must be refused");

    // Fresh rotated token succeeds -> 200 VERIFIED
    const useNew = await expressCall("POST", "/api/v2/public/email-verification/confirm", {
      body: { token: secondTok }
    });
    assert.strictEqual(useNew.status, 200);
    assert.strictEqual(useNew.body.verified, true);
  });

  // ---------------------------------------------------------------------------
  // TEST 17: Public inquiry intake & Platform Admin listing (no raw email exposure)
  // ---------------------------------------------------------------------------
  await runTest("Test 17: POST /api/v2/public/inquiries persists via public intake and GET /api/v2/admin/inquiries masks email", async () => {
    const rawEmail = `counsel-${uniq}@firm.example`;
    const badRes = await expressCall("POST", "/api/v2/public/inquiries", {
      body: {
        sourcePath: "/contact",
        category: "CONTACT",
        email: rawEmail,
        notes: "Short",
        noEmployeeDataConfirmed: false
      }
    });
    assert.strictEqual(badRes.status, 400, "Inquiry without noEmployeeDataConfirmed=true must fail validation");

    const okRes = await expressCall("POST", "/api/v2/public/inquiries", {
      idempotencyKey: `inq-${uniq}`,
      body: {
        sourcePath: "/security/review-request",
        category: "SECURITY_REVIEW",
        email: rawEmail,
        organizationName: "Audit Firm LLP",
        notes: "Requesting architecture security dossier review for procurement.",
        noEmployeeDataConfirmed: true
      }
    });
    assert.strictEqual(okRes.status, 202);
    assert.strictEqual(okRes.body.status, "RECEIVED");
    assert.strictEqual(okRes.body.category, "SECURITY_REVIEW");

    const adminTokRes = await expressCall("POST", "/api/v2/auth/super-admin-token", {
      body: { operator: "superadmin@zoikoabate.dev", stepUp: true }
    });
    assert.strictEqual(adminTokRes.status, 200);
    const listRes = await expressCall("GET", "/api/v2/admin/inquiries", {
      token: adminTokRes.body.token
    });
    assert.strictEqual(listRes.status, 200);
    const found = (listRes.body.items || []).find((i: any) => i.id === okRes.body.id);
    assert.ok(found, "Persisted inquiry must be visible to Platform Admin");
    assert.ok(found.maskedEmail && !String(found.maskedEmail).includes(rawEmail), "Admin listing must mask inquiry email");

    const reviewRes = await expressCall("POST", `/api/v2/admin/inquiries/${okRes.body.id}/status`, {
      token: adminTokRes.body.token,
      body: { status: "REVIEWED", reason: "Security team reviewed procurement dossier request" }
    });
    assert.strictEqual(reviewRes.status, 200);
    assert.strictEqual(reviewRes.body.status, "REVIEWED");
  });

  assert.strictEqual(passed, total);
  console.log(`\n\x1b[32m[SUCCESS] All ${passed}/${total} Registration & Onboarding Security tests PASSED.\x1b[0m\n`);
}

main().catch((err) => {
  console.error("\x1b[31m[REGISTRATION SUITE FAILED]\x1b[0m", err);
  process.exit(1);
});
