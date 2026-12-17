// backend/tools/test-auth-lifecycle.ts
// Complete Tenant Registration, Single-Use Signed Invites, OIDC PKCE + MFA Login,
// Tenant Selection, Session Fixation/Timeout, Server-Side Logout Revocation,
// RP-Initiated IdP Logout, Open-Redirect & CSRF Protection, and Instant Offboarding Suite.

import assert from "node:assert";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { expressCall } from "./simulate-30d-http";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { createDevToken } from "../src/domains/tenant/auth";
import { createSuperAdminToken } from "../src/domains/support";
import { loadConfig, resetConfigCache } from "../src/platform/config";
import { resetOidcKeyCache } from "../src/platform/oidc";
import { signInviteToken, hashInviteEmail, validateAndTouchAuthSession } from "../src/platform/session-store";
import { isPostgresRequired, withTenant } from "../src/platform/db/with-tenant";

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

function extractCookies(headers: Record<string, any>): { cookieHeader: string; sessionCookie: string; csrfToken: string } {
  const raw = headers["set-cookie"];
  const joined = Array.isArray(raw) ? raw.join(", ") : String(raw || "");
  const sessionMatch = joined.match(/abate_session=[^;,\s]+/);
  const csrfMatch = joined.match(/abate_csrf=[^;,\s]+/);
  const sessionCookie = sessionMatch ? sessionMatch[0] : "";
  const csrfCookie = csrfMatch ? csrfMatch[0] : "";
  const csrfToken = csrfCookie ? decodeURIComponent(csrfCookie.slice("abate_csrf=".length)) : "";
  const cookieHeader = [sessionCookie, csrfCookie].filter(Boolean).join("; ");
  return { cookieHeader, sessionCookie, csrfToken };
}

async function main() {
  process.env.APP_ENV = "test";
  resetConfigCache();
  console.log("\x1b[36m=== Abate Tenant Registration, Invite, Login, Logout & Offboarding Suite ===\x1b[0m\n");
  const cfg = loadConfig();
  const suffix = crypto.randomUUID().slice(0, 8);
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: isPostgresRequired() });

  const admin1Token = createSuperAdminToken({
    operator: "alice.admin@zoikoabate.dev",
    stepUpAt: Math.floor(Date.now() / 1000)
  });

  // Generate an ephemeral RS256 OIDC IdP keypair for asymmetric OIDC tests
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const prevPem = process.env.OIDC_PUBLIC_KEY_PEM;
  const prevEndSession = process.env.OIDC_END_SESSION_ENDPOINT;
  const prevClientId = process.env.OIDC_CLIENT_ID;

  process.env.OIDC_PUBLIC_KEY_PEM = publicPem;
  process.env.OIDC_END_SESSION_ENDPOINT = "https://idp.zoikoabate.example/oauth2/logout";
  process.env.OIDC_CLIENT_ID = "abate-pilot-app";
  resetConfigCache();
  resetOidcKeyCache();

  const signIdpJwt = (claims: Record<string, any>, opts: { audience?: string; expiresIn?: string | number } = {}) =>
    jwt.sign(claims, privateKey, {
      algorithm: "RS256",
      issuer: cfg.authIssuer,
      audience: opts.audience ?? cfg.authAudience,
      expiresIn: (opts.expiresIn ?? "1h") as any
    });

  try {
    let demoRequestId = "";
    await check("Demo Request Intake: validates consent & no-employee-data attestation, rejects extra fields, visible to Super Admin", async () => {
      const noConsent = await expressCall("POST", "/api/v2/public/demo-requests", {
        body: {
          email: `lead-${suffix}@firm.example`,
          fullName: "Jordan Patel",
          organizationName: `Harbor Legal ${suffix}`,
          region: "eu-west-2",
          areaOfInterest: "Legal psychosocial risk assurance",
          consentGiven: false,
          noEmployeeDataConfirmed: true
        }
      });
      assert.strictEqual(noConsent.status, 400, "Missing consent must be rejected");

      const extraField = await expressCall("POST", "/api/v2/public/demo-requests", {
        body: {
          email: `lead-${suffix}@firm.example`,
          fullName: "Jordan Patel",
          organizationName: `Harbor Legal ${suffix}`,
          region: "eu-west-2",
          areaOfInterest: "Legal psychosocial risk assurance",
          consentGiven: true,
          noEmployeeDataConfirmed: true,
          employeeNames: ["Alice"]
        }
      });
      assert.strictEqual(extraField.status, 400, "Unknown/employee fields must be rejected strictly");

      const ok = await expressCall("POST", "/api/v2/public/demo-requests", {
        body: {
          email: `lead-${suffix}@firm.example`,
          fullName: "Jordan Patel",
          organizationName: `Harbor Legal ${suffix}`,
          region: "eu-west-2",
          areaOfInterest: "Legal psychosocial risk assurance",
          consentGiven: true,
          noEmployeeDataConfirmed: true
        }
      });
      assert.strictEqual(ok.status, 201);
      assert.strictEqual(ok.body.status, "PENDING");
      demoRequestId = ok.body.id;

      const list = await expressCall("GET", "/api/v2/admin/demo-requests", { token: admin1Token });
      assert.strictEqual(list.status, 200);
      assert.ok(list.body.items.some((d: any) => d.id === demoRequestId));
    });

    let newTenantId = "";
    let newRootOrgId = "";
    const firstAdminEmail = `first.admin.${suffix}@harbor.example`;
    let firstInviteToken = "";
    let resentInviteToken = "";

    await check("Tenant Registration & First Admin Bootstrap Invite: PROVISIONED/INVITED -> resend cancels old link -> accept with MFA -> ACTIVE", async () => {
      const created = await expressCall("POST", "/api/v2/admin/tenants", {
        token: admin1Token,
        body: {
          name: `Harbor Legal ${suffix}`,
          region: "eu-west-2",
          sectorKey: "LEGAL",
          jurisdictionConfigRef: "uk-sra-v1",
          firstAdminEmail,
          inviteExpiresInHours: 48,
          demoRequestId,
          reason: "Provisioning pilot tenant from approved demo request"
        }
      });
      assert.strictEqual(created.status, 201, `Tenant creation failed: ${created.raw}`);
      assert.strictEqual(created.body.state, "INVITED");
      assert.ok(created.body.bootstrapInvite?.inviteToken);
      newTenantId = created.body.id;
      newRootOrgId = created.body.rootOrganizationId;
      firstInviteToken = created.body.bootstrapInvite.inviteToken;

      // Resending cancels the old bootstrap invite link
      const resent = await expressCall("POST", `/api/v2/admin/tenants/${newTenantId}/bootstrap-invite`, {
        token: admin1Token,
        body: {
          email: firstAdminEmail,
          expiresInHours: 48,
          reason: "Re-sending bootstrap invite link"
        }
      });
      assert.strictEqual(resent.status, 201);
      resentInviteToken = resent.body.inviteToken;
      assert.notStrictEqual(resentInviteToken, firstInviteToken);

      // Old link is refused (409 CONFLICT — revoked by resend)
      const oldAttempt = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: firstInviteToken, email: firstAdminEmail, mfaConfirmed: true }
      });
      assert.strictEqual(oldAttempt.status, 409, "Resent old bootstrap invite must be refused");

      // Wrong email is refused (403 FORBIDDEN)
      const wrongEmail = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resentInviteToken, email: `wrong.${suffix}@harbor.example`, mfaConfirmed: true }
      });
      assert.strictEqual(wrongEmail.status, 403, "Wrong-email invite acceptance must be refused");

      // Wrong tenant is refused (403 FORBIDDEN)
      const wrongTenant = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resentInviteToken, email: firstAdminEmail, tenantId: GOLDEN_01.tenantA.id, mfaConfirmed: true }
      });
      assert.strictEqual(wrongTenant.status, 403, "Wrong-tenant invite acceptance must be refused");

      // Missing MFA is refused (401 UNAUTHENTICATED)
      const noMfa = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resentInviteToken, email: firstAdminEmail, mfaConfirmed: false }
      });
      assert.strictEqual(noMfa.status, 401, "Missing MFA on invite acceptance must be refused");

      // Expired signed token is refused (409 CONFLICT)
      const expiredToken = signInviteToken({
        inviteId: crypto.randomUUID(),
        tenantId: newTenantId,
        kind: "platform",
        emailHash: hashInviteEmail(firstAdminEmail),
        domainRole: "EMPLOYER_ADMIN",
        expiresInSeconds: 60
      });
      // Forge an already-expired JWT directly to test expiration check
      const expiredRaw = jwt.sign(
        {
          inv_id: crypto.randomUUID(),
          tenant_id: newTenantId,
          inv_kind: "platform",
          email_hash: hashInviteEmail(firstAdminEmail),
          domain_role: "EMPLOYER_ADMIN",
          typ: "abate_invite",
          exp: Math.floor(Date.now() / 1000) - 60
        },
        crypto.createHmac("sha256", loadConfig().authSecret).update("abate-invite-v1").digest(),
        { algorithm: "HS256", issuer: loadConfig().authIssuer, audience: `${loadConfig().authAudience}:invite` }
      );
      assert.ok(expiredToken.length > 20);
      const expRes = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: expiredRaw, email: firstAdminEmail, mfaConfirmed: true }
      });
      assert.strictEqual(expRes.status, 409, "Expired invite token must be refused");

      // Valid accept with MFA activates tenant and creates EMPLOYER_ADMIN membership
      const accepted = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resentInviteToken, email: firstAdminEmail, mfaConfirmed: true }
      });
      assert.strictEqual(accepted.status, 200, `Invite accept failed: ${accepted.raw}`);
      assert.strictEqual(accepted.body.tenantState, "ACTIVE");
      assert.strictEqual(accepted.body.domainRole, "EMPLOYER_ADMIN");

      // Reusing accepted single-use link is refused (409 CONFLICT)
      const reused = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resentInviteToken, email: firstAdminEmail, mfaConfirmed: true }
      });
      assert.strictEqual(reused.status, 409, "Single-use invite reuse must be refused");
    });

    const userEmail = `risk.owner.${suffix}@harbor.example`;
    let userPrincipalId = "";
    let userMembershipId = "";

    await check("Tenant Admin Invites User (RISK_OWNER) with valid_from/valid_to, resend cancels old link, accept creates membership", async () => {
      const adminToken = createDevToken({
        tenantId: newTenantId,
        subject: firstAdminEmail,
        role: "EMPLOYER_ADMIN"
      });
      const inv1 = await expressCall("POST", "/api/v2/tenant-admin/invitations", {
        token: adminToken,
        headers: { "idempotency-key": `idem-inv1-${suffix}` },
        body: {
          email: userEmail,
          organizationId: newRootOrgId,
          domainRole: "RISK_OWNER",
          expiresInHours: 48,
          reason: "Inviting Risk Owner for pilot workspace"
        }
      });
      assert.ok([200, 201].includes(inv1.status), `Tenant invite failed: ${inv1.raw}`);
      assert.ok(inv1.body.inviteToken);

      const resent = await expressCall("POST", `/api/v2/tenant-admin/invitations/${inv1.body.id}/resend`, {
        token: adminToken,
        headers: { "idempotency-key": `idem-resend-${suffix}` },
        body: {
          email: userEmail,
          expiresInHours: 24,
          reason: "Re-sending invite link to Risk Owner"
        }
      });
      assert.ok([200, 201].includes(resent.status), `Resend failed: ${resent.raw}`);

      // Original link must be refused
      const oldTry = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: inv1.body.inviteToken, email: userEmail, mfaConfirmed: true }
      });
      assert.strictEqual(oldTry.status, 409, "Old tenant invite link must be cancelled on resend");

      // New link succeeds
      const acc = await expressCall("POST", "/api/v2/auth/invitations/accept", {
        body: { inviteToken: resent.body.inviteToken, email: userEmail, mfaConfirmed: true }
      });
      assert.strictEqual(acc.status, 200, `User invite accept failed: ${acc.raw}`);
      assert.strictEqual(acc.body.domainRole, "RISK_OWNER");
      userPrincipalId = acc.body.principalId;
      userMembershipId = acc.body.membershipId;
    });

    await check("Login Security: wrong audience (401), expired token (401), forged tenant claim (403), admin without MFA (401)", async () => {
      const wrongAudJwt = signIdpJwt(
        { sub: userEmail, tenant_id: newTenantId, role: "RISK_OWNER", amr: ["mfa"] },
        { audience: "wrong-audience" }
      );
      const rAud = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: wrongAudJwt } });
      assert.strictEqual(rAud.status, 401, "Wrong audience must return 401");

      const expiredJwt = signIdpJwt(
        { sub: userEmail, tenant_id: newTenantId, role: "RISK_OWNER", amr: ["mfa"] },
        { expiresIn: -10 }
      );
      const rExp = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: expiredJwt } });
      assert.strictEqual(rExp.status, 401, "Expired token must return 401");

      const forgedTenantJwt = signIdpJwt({
        sub: userEmail,
        tenant_id: GOLDEN_01.tenantB.id,
        role: "RISK_OWNER",
        amr: ["mfa"]
      });
      const rForged = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: forgedTenantJwt } });
      assert.strictEqual(rForged.status, 403, "Forged foreign tenant claim must be refused");

      const missingTenantJwt = signIdpJwt({
        sub: userEmail,
        tenant_id: "00000000-0000-4000-9999-000000000099",
        role: "RISK_OWNER",
        amr: ["mfa"]
      });
      const rMissing = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: missingTenantJwt } });
      assert.strictEqual(rMissing.status, 403, "Missing tenant must return same 403 status");
      assert.strictEqual(rForged.body.message, rMissing.body.message, "Foreign and missing tenant must return identical safe error message");

      const adminNoMfaJwt = signIdpJwt({
        sub: firstAdminEmail,
        tenant_id: newTenantId,
        role: "EMPLOYER_ADMIN"
      });
      const rAdminNoMfa = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: adminNoMfaJwt } });
      assert.strictEqual(rAdminNoMfa.status, 401, "Admin OIDC login without MFA must be refused with 401");
    });

    await check("Tenant Selection & Isolation: single tenant auto-skips, foreign/missing return identical 404, session rotation prevents fixation", async () => {
      const validJwt = signIdpJwt({
        sub: userEmail,
        tenant_id: newTenantId,
        role: "RISK_OWNER",
        amr: ["mfa"],
        auth_time: Math.floor(Date.now() / 1000)
      });
      const login1 = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      assert.strictEqual(login1.status, 200, `OIDC exchange failed: ${login1.raw}`);
      const c1 = extractCookies(login1.headers);
      assert.ok(c1.sessionCookie && c1.csrfToken);

      // Single tenant returns autoSelect=true
      const tenantsRes = await expressCall("GET", "/api/v2/auth/tenants", { headers: { cookie: c1.cookieHeader } });
      assert.strictEqual(tenantsRes.status, 200);
      assert.strictEqual(tenantsRes.body.items.length, 1);
      assert.strictEqual(tenantsRes.body.autoSelect, true);

      // Attempting to select foreign Tenant B vs nonexistent tenant yields identical 404
      const selForeign = await expressCall("POST", "/api/v2/auth/select-tenant", {
        headers: { cookie: c1.cookieHeader },
        body: { tenantId: GOLDEN_01.tenantB.id }
      });
      const selMissing = await expressCall("POST", "/api/v2/auth/select-tenant", {
        headers: { cookie: c1.cookieHeader },
        body: { tenantId: "00000000-0000-4000-9999-000000000099" }
      });
      assert.strictEqual(selForeign.status, 404);
      assert.strictEqual(selMissing.status, 404);
      assert.strictEqual(selForeign.body.message, selMissing.body.message);

      // Re-login rotates session ID (prevents session fixation: old cookie is revoked)
      const login2 = await expressCall("POST", "/api/v2/auth/oidc/exchange", {
        headers: { cookie: c1.cookieHeader },
        body: { idToken: validJwt }
      });
      assert.strictEqual(login2.status, 200);
      assert.notStrictEqual(login2.body.sessionId, login1.body.sessionId, "Session ID must rotate on re-login");

      const replayOld = await expressCall("GET", "/api/v2/me", { headers: { cookie: c1.cookieHeader } });
      assert.strictEqual(replayOld.status, 401, "Prior pre-login session cookie must be rejected after rotation");
    });

    await check("Logout Security: CSRF check, open-redirect block, RP-initiated IdP URL, server-side revocation & sign-out everywhere", async () => {
      const validJwt = signIdpJwt({
        sub: userEmail,
        tenant_id: newTenantId,
        role: "RISK_OWNER",
        amr: ["mfa"]
      });
      const loginA = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const loginB = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const cA = extractCookies(loginA.headers);
      const cB = extractCookies(loginB.headers);

      // Logout without X-Csrf-Token when abate_csrf cookie is present -> 403 CSRF
      const noCsrf = await expressCall("POST", "/api/v2/auth/logout", {
        headers: { cookie: cA.cookieHeader }
      });
      assert.strictEqual(noCsrf.status, 403, "Logout without matching X-Csrf-Token must be blocked");

      // Open redirect attempt -> 400 VALIDATION
      const openRedir = await expressCall("POST", "/api/v2/auth/logout", {
        headers: { cookie: cA.cookieHeader, "x-csrf-token": cA.csrfToken },
        body: { postLogoutRedirectUri: "https://evil.attacker.example/steal" }
      });
      assert.strictEqual(openRedir.status, 400, "Open redirect on logout must be blocked");

      // Valid logout revokes server session and returns allow-listed RP-initiated IdP URL
      const okLogout = await expressCall("POST", "/api/v2/auth/logout", {
        headers: { cookie: cA.cookieHeader, "x-csrf-token": cA.csrfToken },
        body: { postLogoutRedirectUri: `${loadConfig().clientUrl}/login`, rpInitiated: true }
      });
      assert.strictEqual(okLogout.status, 200);
      assert.strictEqual(okLogout.body.loggedOut, true);
      assert.strictEqual(okLogout.body.revokedSessions, 1);
      assert.ok(String(okLogout.body.endSessionUrl).startsWith("https://idp.zoikoabate.example/oauth2/logout"));

      // Replaying logged-out session cookie MUST fail with 401
      const replayAfterLogout = await expressCall("GET", "/api/v2/me", { headers: { cookie: cA.sessionCookie } });
      assert.strictEqual(replayAfterLogout.status, 401, "Replaying cookie after logout must return 401");

      // Spec path POST /auth/logout (ZAB-WEB-URL-001 §14) must revoke the server session too, not only clear cookies
      const loginSpec = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const cSpec = extractCookies(loginSpec.headers);
      assert.strictEqual((await expressCall("GET", "/api/v2/me", { headers: { cookie: cSpec.sessionCookie } })).status, 200);
      const getLogout = await expressCall("GET", "/auth/logout");
      assert.strictEqual(getLogout.status, 405, "GET /auth/logout must be refused");
      const specNoCsrf = await expressCall("POST", "/auth/logout", { headers: { cookie: cSpec.cookieHeader } });
      assert.strictEqual(specNoCsrf.status, 403, "/auth/logout without matching X-Csrf-Token must be blocked");
      const specLogout = await expressCall("POST", "/auth/logout", {
        headers: { cookie: cSpec.cookieHeader, "x-csrf-token": cSpec.csrfToken }
      });
      assert.strictEqual(specLogout.status, 200);
      assert.strictEqual(specLogout.body.revokedSessions, 1, "/auth/logout must revoke the server-side session");
      const replayAfterSpecLogout = await expressCall("GET", "/api/v2/me", { headers: { cookie: cSpec.sessionCookie } });
      assert.strictEqual(replayAfterSpecLogout.status, 401, "Replaying cookie after /auth/logout must return 401");

      // Login C alongside active session B, then Sign Out Everywhere kills BOTH B and C
      const loginC = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const cC = extractCookies(loginC.headers);
      const logoutAll = await expressCall("POST", "/api/v2/auth/logout-all", {
        headers: { cookie: cC.cookieHeader, "x-csrf-token": cC.csrfToken }
      });
      assert.strictEqual(logoutAll.status, 200);
      assert.ok(logoutAll.body.revokedSessions >= 2, "Sign out everywhere must revoke all active sessions");

      const replayB = await expressCall("GET", "/api/v2/me", { headers: { cookie: cB.sessionCookie } });
      const replayC = await expressCall("GET", "/api/v2/me", { headers: { cookie: cC.sessionCookie } });
      assert.strictEqual(replayB.status, 401);
      assert.strictEqual(replayC.status, 401);
    });

    await check("Offboarding & Admin-Forced Logout: revoke-sessions and ending membership kill active sessions immediately", async () => {
      const validJwt = signIdpJwt({
        sub: userEmail,
        tenant_id: newTenantId,
        role: "RISK_OWNER",
        amr: ["mfa"]
      });
      const adminToken = createDevToken({
        tenantId: newTenantId,
        subject: firstAdminEmail,
        role: "EMPLOYER_ADMIN"
      });

      // Session 1: durable cookie refresh requires CSRF, rotates cookies, and refuses revoked sessions
      const s1 = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const c1 = extractCookies(s1.headers);
      assert.strictEqual((await expressCall("GET", "/api/v2/me", { headers: { cookie: c1.sessionCookie } })).status, 200);

      const refreshNoCsrf = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: c1.cookieHeader },
        body: {}
      });
      assert.strictEqual(refreshNoCsrf.status, 403, "Session refresh without X-Csrf-Token must be refused");

      const refreshOk = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: c1.cookieHeader, "x-csrf-token": c1.csrfToken },
        body: {}
      });
      assert.strictEqual(refreshOk.status, 200, "Session refresh with valid cookie + CSRF must succeed");
      assert.strictEqual(refreshOk.body.refreshed, true);
      const c1Rotated = extractCookies(refreshOk.headers);
      assert.strictEqual((await expressCall("GET", "/api/v2/me", { headers: { cookie: c1Rotated.sessionCookie } })).status, 200);

      // Admin-forced logout kills the refreshed session immediately and blocks future refresh
      const forced = await expressCall("POST", `/api/v2/tenant-admin/users/${userPrincipalId}/revoke-sessions`, {
        token: adminToken,
        headers: { "idempotency-key": `idem-force-${suffix}` },
        body: { reason: "Security incident forced logout" }
      });
      assert.strictEqual(forced.status, 200);
      assert.ok(forced.body.revokedSessions >= 1);
      assert.strictEqual((await expressCall("GET", "/api/v2/me", { headers: { cookie: c1Rotated.sessionCookie } })).status, 401);
      const refreshRevoked = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: c1Rotated.cookieHeader, "x-csrf-token": c1Rotated.csrfToken },
        body: {}
      });
      assert.strictEqual(refreshRevoked.status, 401, "Session refresh on revoked session must fail closed with 401");

      // Session 2: ending membership kills active session immediately
      const s2 = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: validJwt } });
      const c2 = extractCookies(s2.headers);
      assert.strictEqual((await expressCall("GET", "/api/v2/me", { headers: { cookie: c2.sessionCookie } })).status, 200);

      const ended = await expressCall("POST", `/api/v2/tenant-admin/memberships/${userMembershipId}/end`, {
        token: adminToken,
        headers: { "idempotency-key": `idem-end-${suffix}` },
        body: { reason: "Member departed organization" }
      });
      assert.strictEqual(ended.status, 200);
      assert.ok(ended.body.revokedSessions >= 1);

      const afterOffboard = await expressCall("GET", "/api/v2/me", { headers: { cookie: c2.sessionCookie } });
      assert.strictEqual(afterOffboard.status, 401, "Session must be revoked immediately upon membership end");

      // Audit trail recorded auth.logout, auth.logout_all, and tenant.user.revoke_sessions
      const audits = await withTenant(newTenantId, async (tx) => (await tx.q(`SELECT command FROM audit_event`)).rows);
      const cmds = new Set(audits.map((a: any) => a.command));
      assert.ok(cmds.has("auth.oidc.login"), "Audit must record auth.oidc.login");
      assert.ok(cmds.has("auth.logout"), "Audit must record auth.logout");
      assert.ok(cmds.has("auth.logout_all"), "Audit must record auth.logout_all");
      assert.ok(cmds.has("tenant.user.revoke_sessions"), "Audit must record tenant.user.revoke_sessions");
    });

    await check("Session Refresh Security: blocks Super Admin cookies, preserves auth_time/step-up, enforces absolute timeout, and stops after logout", async () => {
      // 1. Fresh tenant OIDC session with an older auth_time (e.g., 1800s ago)
      const oldAuthTime = Math.floor(Date.now() / 1000) - 1800;
      const oldAuthJwt = signIdpJwt({
        sub: firstAdminEmail,
        tenant_id: newTenantId,
        role: "EMPLOYER_ADMIN",
        amr: ["pwd", "mfa"],
        auth_time: oldAuthTime
      });
      const loginRes = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: oldAuthJwt } });
      assert.strictEqual(loginRes.status, 200, `Expected 200 on OIDC exchange, got ${loginRes.status}`);
      const cookies = extractCookies(loginRes.headers);
      const sessionId = String(loginRes.body.sessionId);
      const origAbs = String(loginRes.body.absoluteExpiresAt);

      // Refresh preserves original auth_time (cannot reset auth_time to bypass step-up) and never mints admin cookie
      const refRes = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: cookies.cookieHeader, "x-csrf-token": cookies.csrfToken },
        body: {}
      });
      assert.strictEqual(refRes.status, 200);
      const rawSetCookie = Array.isArray(refRes.headers["set-cookie"])
        ? refRes.headers["set-cookie"].join("; ")
        : String(refRes.headers["set-cookie"] || "");
      assert.ok(!rawSetCookie.includes("abate_admin_session="), "Tenant session refresh must never set abate_admin_session");
      const rotated = extractCookies(refRes.headers);
      const rotatedToken = decodeURIComponent(rotated.sessionCookie.slice("abate_session=".length));
      const decodedRotated = jwt.decode(rotatedToken) as Record<string, any>;
      assert.strictEqual(decodedRotated?.auth_time, oldAuthTime, "Session refresh must preserve original auth_time without bumping it");

      // Refreshed tenant cookie cannot access Super Admin or four-eyes routes
      const adminProbe = await expressCall("GET", "/api/v2/admin/me", {
        headers: { cookie: rotated.sessionCookie }
      });
      assert.strictEqual(adminProbe.status, 401, "Refreshed tenant cookie must be rejected on /api/v2/admin/me");

      // 2. Super Admin token/cookie cannot be refreshed or extended via /api/v2/auth/session/refresh
      const adminAsAdminCookie = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: `abate_admin_session=${encodeURIComponent(admin1Token)}` },
        body: {}
      });
      assert.strictEqual(adminAsAdminCookie.status, 401, "abate_admin_session must not be accepted by /auth/session/refresh");

      // Missing abate_csrf cookie (even with valid abate_session) must be refused (403)
      const refreshMissingCsrfCookie = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: rotated.sessionCookie },
        body: {}
      });
      assert.strictEqual(refreshMissingCsrfCookie.status, 403, "Session refresh without abate_csrf cookie must be rejected (403)");

      // Super Admin JWT passed as abate_session (even with matching CSRF) must be rejected (401)
      const dummyCsrf = "csrf-probe-token";
      const adminAsTenantCookie = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: {
          cookie: `abate_session=${encodeURIComponent(admin1Token)}; abate_csrf=${dummyCsrf}`,
          "x-csrf-token": dummyCsrf
        },
        body: {}
      });
      assert.strictEqual(adminAsTenantCookie.status, 401, "Super Admin JWT passed as abate_session must be rejected (401)");

      const noAdminRefresh = await expressCall("POST", "/api/v2/admin/session/refresh", {
        headers: { authorization: `Bearer ${admin1Token}` },
        body: {}
      });
      // Note: expressCall invokes app(req, res, done) where unmatched routes return body=null, raw="" (Node ServerResponse defaults statusCode=200)
      assert.ok(
        noAdminRefresh.status === 404 || (noAdminRefresh.body === null && noAdminRefresh.raw === ""),
        `No separate /api/v2/admin/session/refresh route may exist (got status=${noAdminRefresh.status}, raw=${noAdminRefresh.raw})`
      );

      // Refreshed tenant cookie cannot invoke Super Admin step-up or destructive/four-eyes tenant suspension
      const stepUpProbe = await expressCall("POST", "/api/v2/admin/session/step-up", {
        headers: { cookie: rotated.cookieHeader, "x-csrf-token": rotated.csrfToken },
        body: {}
      });
      assert.strictEqual(stepUpProbe.status, 401, "Refreshed tenant cookie must not satisfy /api/v2/admin/session/step-up");

      // 3. After user sign-out (/api/v2/auth/logout), replaying the previous cookie against /session/refresh returns 401
      const logoutRes = await expressCall("POST", "/api/v2/auth/logout", {
        headers: { cookie: rotated.cookieHeader, "x-csrf-token": rotated.csrfToken },
        body: {}
      });
      assert.ok(logoutRes.status === 200 || logoutRes.status === 204, `Expected 200/204 on logout, got ${logoutRes.status}`);
      const refAfterLogout = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: rotated.cookieHeader, "x-csrf-token": rotated.csrfToken },
        body: {}
      });
      assert.strictEqual(refAfterLogout.status, 401, "Session refresh must return 401 after sign-out");

      // 4. Cannot extend past absolute_expires_at (and normal refresh keeps absolute_expires_at unchanged)
      const absAfterRefresh = await withTenant(newTenantId, async (tx) => {
        const r = await tx.q(`SELECT absolute_expires_at FROM auth_session WHERE id = $1`, [sessionId]);
        const raw = r.rows[0]?.absolute_expires_at;
        return raw instanceof Date ? raw.toISOString() : String(raw || "");
      });
      assert.strictEqual(new Date(absAfterRefresh).getTime(), new Date(origAbs).getTime(), "Refresh must not extend absolute_expires_at");

      const login2 = await expressCall("POST", "/api/v2/auth/oidc/exchange", { body: { idToken: oldAuthJwt } });
      assert.strictEqual(login2.status, 200);
      const cookies2 = extractCookies(login2.headers);
      const sessionId2 = String(login2.body.sessionId);
      assert.notStrictEqual(sessionId2, sessionId);
      const pastAbsDate = new Date(Date.parse(String(login2.body.absoluteExpiresAt)) + 1000);
      await assert.rejects(
        () => validateAndTouchAuthSession(newTenantId, sessionId2, pastAbsDate, loadConfig()),
        (err: any) => err?.code === "UNAUTHENTICATED",
        "validateAndTouchAuthSession must reject and revoke sessions past absolute_expires_at"
      );
      const refPastAbs = await expressCall("POST", "/api/v2/auth/session/refresh", {
        headers: { cookie: cookies2.cookieHeader, "x-csrf-token": cookies2.csrfToken },
        body: {}
      });
      assert.strictEqual(refPastAbs.status, 401, "Session refresh must refuse sessions revoked by absolute_expires_at");
    });

    console.log(`\n\x1b[32m✔ Auth, Registration, Invite, Logout & Offboarding Suite PASSED (${passed} checks).\x1b[0m\n`);
  } finally {
    if (prevPem === undefined) delete process.env.OIDC_PUBLIC_KEY_PEM;
    else process.env.OIDC_PUBLIC_KEY_PEM = prevPem;
    if (prevEndSession === undefined) delete process.env.OIDC_END_SESSION_ENDPOINT;
    else process.env.OIDC_END_SESSION_ENDPOINT = prevEndSession;
    if (prevClientId === undefined) delete process.env.OIDC_CLIENT_ID;
    else process.env.OIDC_CLIENT_ID = prevClientId;
    resetConfigCache();
    resetOidcKeyCache();
  }
}

main().catch((err) => {
  console.error("\x1b[31m[AUTH LIFECYCLE TEST SUITE FAILED]\x1b[0m", err);
  process.exit(1);
});
