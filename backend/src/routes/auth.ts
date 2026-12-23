// backend/src/routes/auth.ts
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { loadConfig, isDevTokenEnabled, isHardenedEnv, type AppConfig } from "../platform/config";
import { sendDemoRequestAck } from "../platform/mailer";
import {
  verifyOidcJwt,
  extractTenantClaimsFromOidc,
  hasOidcMfaClaim,
  verifyPkceS256,
  exchangeOidcAuthorizationCodeDetailed,
  createSessionCookieToken,
  verifySessionCookieToken,
  formatSessionCookie,
  formatClearSessionCookie,
  formatCsrfCookie,
  formatClearCsrfCookie,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
  CSRF_COOKIE_NAME
} from "../platform/oidc";
import {
  createAuthSession,
  validateAndTouchAuthSession,
  revokeAuthSession,
  revokeAllSubjectSessions,
  revokeAdminSession,
  verifyInviteToken,
  hashInviteEmail,
  hashToken,
  resolveSafeLogoutRedirect,
  buildRpInitiatedLogoutUrl
} from "../platform/session-store";
import { toErrorResponse, AppError } from "../platform/errors";
import { TokenRequestBody } from "../contracts";
import { authenticate, resolveActor, createDevToken, computeAllowedActions } from "../domains/tenant/auth";
import {
  formatClearAdminSessionCookies,
  ADMIN_SESSION_COOKIE_NAME,
  verifyAdminOidcSessionCookieToken
} from "../domains/support";
import { getTenant } from "../domains/tenant/commands";
import { withTenant, withPlatformAdmin, withPublicIntake } from "../platform/db/with-tenant";
import { resolveTenantSectorProfile } from "../domains/lifecycle";
import { getHeader } from "./helpers";
import { isLiveActionProviderEnabled } from "../domains/actions/providers/http-action-provider";
import { hashRateLimitKey } from "../platform/rate-limit";

const demoIntakeBuckets = new Map<string, { start: number; count: number }>();
function consumeDemoBucket(key: string, limit: number, windowMs: number, now: number): { allowed: boolean; retryAfterSec: number } {
  let b = demoIntakeBuckets.get(key);
  if (!b || now - b.start >= windowMs) {
    b = { start: now, count: 0 };
    demoIntakeBuckets.set(key, b);
  }
  b.count++;
  if (b.count > limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

const DemoRequestBody = z.object({
  email: z.string().trim().email().max(180),
  fullName: z.string().trim().min(2).max(120),
  organizationName: z.string().trim().min(2).max(160),
  region: z.string().trim().min(2).max(40),
  areaOfInterest: z.string().trim().min(2).max(200),
  consentGiven: z.literal(true),
  noEmployeeDataConfirmed: z.literal(true),
  // Honeypot field: must remain empty for legitimate human submissions
  website: z.string().max(200).optional()
}).strict();

const AcceptInviteBody = z.object({
  inviteToken: z.string().trim().min(20).max(4096),
  email: z.string().trim().email().max(180),
  externalSubject: z.string().trim().min(3).max(160).optional(),
  tenantId: z.string().uuid().optional(),
  mfaConfirmed: z.boolean().default(false),
  idToken: z.string().trim().min(20).max(8192).optional()
}).strict();

const SelectTenantBody = z.object({
  tenantId: z.string().uuid()
}).strict();

const LogoutBody = z.object({
  postLogoutRedirectUri: z.string().trim().max(1024).optional(),
  rpInitiated: z.boolean().optional()
}).strict();

/**
 * Server-side revocation shared by every logout route: revokes the tenant CookieSession (with an audit event)
 * and the platform-admin session named by the request cookies. Invalid or expired cookies are ignored so the
 * caller can still clear them. Returns how many tenant sessions were revoked.
 */
async function revokeSessionsFromRequestCookies(req: Request, cfg: AppConfig, rpInitiated: boolean): Promise<number> {
  let revokedSessions = 0;

  const cookieToken = readCookieFromHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  if (cookieToken) {
    try {
      const session = verifySessionCookieToken(cookieToken, cfg);
      if (session.sessionId) {
        revokedSessions += await revokeAuthSession(session.tenantId, session.sessionId, "USER_LOGOUT");
        await withTenant(session.tenantId, async (tx) => {
          await tx.q(
            `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              session.tenantId,
              null,
              "WORKPLACE_RISK_ASSESSMENT",
              "auth.logout",
              "auth_session",
              session.sessionId,
              1,
              "SUCCESS",
              JSON.stringify(["revoked:server_session", `rp_initiated:${rpInitiated}`])
            ]
          );
        }).catch(() => { });
      }
    } catch {
      // Expired/invalid cookie still gets cleared
    }
  }

  const adminCookie = readCookieFromHeader(req.headers.cookie, ADMIN_SESSION_COOKIE_NAME);
  if (adminCookie) {
    try {
      const oidcAdmin = verifyAdminOidcSessionCookieToken(adminCookie, cfg);
      if (oidcAdmin?.sessionId) {
        await revokeAdminSession(oidcAdmin.sessionId, "ADMIN_LOGOUT");
      }
    } catch {
      // ignore
    }
  }

  return revokedSessions;
}

function assertLogoutCsrf(req: Request): void {
  const cfg = loadConfig();
  const origin = getHeader(req, "origin");
  if (origin) {
    try {
      const allowed = new Set<string>([new URL(cfg.clientUrl).origin]);
      for (const u of cfg.postLogoutRedirectAllowlist) {
        try {
          allowed.add(new URL(u).origin);
        } catch {
          // ignore malformed allowlist entry
        }
      }
      if (!allowed.has(new URL(origin).origin)) {
        throw new AppError("FORBIDDEN", "CSRF check failed: cross-origin logout request refused.");
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError("FORBIDDEN", "CSRF check failed: malformed Origin header.");
    }
  }

  const csrfCookie = readCookieFromHeader(req.headers.cookie, CSRF_COOKIE_NAME);
  if (csrfCookie) {
    const csrfHeader = getHeader(req, "x-csrf-token");
    if (!csrfHeader || csrfHeader !== csrfCookie) {
      throw new AppError("FORBIDDEN", "CSRF check failed: missing or mismatched X-Csrf-Token header.");
    }
  }
}

/** A suspended or offboarding tenant takes no new members, and accepting an invite must never reactivate it. */
function assertTenantAcceptsMembers(state: unknown): void {
  if (state === "SUSPENDED" || state === "OFFBOARDING") {
    throw new AppError("CONFLICT", `Invitation cannot be accepted while the workspace is ${state}.`);
  }
}

export function registerAuthRoutes(app: Express): void {
  // -------------------------------------------------------------
  // Public Demo Request Intake (/api/v2/public/demo-requests)
  // Sales-led onboarding: stores intake fields, consent, timestamp; strictly forbids employee data.
  // -------------------------------------------------------------
  app.post("/api/v2/public/demo-requests", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const input = DemoRequestBody.parse(req.body);

      if (input.website && input.website.trim().length > 0) {
        throw new AppError("VALIDATION", "Submission could not be accepted.");
      }

      const ip = String(req.ip || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
      const ipHash = hashRateLimitKey(`demo_ip:${ip}`, cfg.pseudonymSecret);
      const emailHash = hashRateLimitKey(`demo_email:${input.email.toLowerCase()}`, cfg.pseudonymSecret);
      const windowMs = 15 * 60 * 1000;
      const nowMs = Date.now();
      const ipCheck = consumeDemoBucket(`demo:ip:${ipHash}`, cfg.appEnv === "test" ? 30 : 10, windowMs, nowMs);
      if (!ipCheck.allowed) {
        res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many demo requests from this network. Please wait and try again.",
          retryAfterSeconds: ipCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }
      const emailCheck = consumeDemoBucket(`demo:email:${emailHash}`, cfg.appEnv === "test" ? 10 : 3, windowMs, nowMs);
      if (!emailCheck.allowed) {
        res.setHeader("Retry-After", String(emailCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many demo requests for this email address. Please wait and try again.",
          retryAfterSeconds: emailCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      await withPublicIntake(async (tx) => {
        await tx.q(
          `INSERT INTO demo_request (
             id, email, full_name, organization_name, region, area_of_interest,
             consent_given, no_employee_data_confirmed
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            input.email.toLowerCase(),
            input.fullName,
            input.organizationName,
            input.region,
            input.areaOfInterest,
            true,
            true
          ]
        );
      });

      void sendDemoRequestAck({ to: input.email, fullName: input.fullName, organizationName: input.organizationName });

      res.status(201).json({
        id,
        status: "PENDING",
        organizationName: input.organizationName,
        region: input.region,
        areaOfInterest: input.areaOfInterest,
        consentGiven: true,
        noEmployeeDataConfirmed: true,
        createdAt,
        message: "Demo request recorded. Our onboarding team will review your sector pack, region, and jurisdiction before provisioning a tenant."
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Single-Use Signed Invitation Acceptance (/api/v2/auth/invitations/accept & /api/v2/public/invitations/accept)
  // Refuses expired, reused, revoked, wrong-email, or wrong-tenant links; requires MFA.
  // -------------------------------------------------------------
  const handleAcceptInvitation = async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const input = AcceptInviteBody.parse(req.body);
      const claims = verifyInviteToken(input.inviteToken, cfg);
      const providedTokenHash = hashToken(input.inviteToken);
      const providedEmailHash = hashInviteEmail(input.email, cfg);

      if (input.tenantId && input.tenantId !== claims.tenantId) {
        throw new AppError("FORBIDDEN", "Invitation does not match the specified tenant.");
      }
      if (providedEmailHash !== claims.emailHash) {
        throw new AppError("FORBIDDEN", "Invitation is bound to a different email address.");
      }

      let mfaSatisfied = !isHardenedEnv(cfg.appEnv) && input.mfaConfirmed;
      let resolvedSubject = input.externalSubject || input.email.toLowerCase();
      let tokenSubject: string | null = null;
      if (input.idToken) {
        const oidcClaims = await verifyOidcJwt(input.idToken, { cfg });
        if (typeof oidcClaims.sub === "string" && oidcClaims.sub) {
          resolvedSubject = oidcClaims.sub;
          tokenSubject = oidcClaims.sub;
        }
        if (hasOidcMfaClaim(oidcClaims)) {
          mfaSatisfied = true;
        }
      }

      if (!mfaSatisfied) {
        // Say why, so an operator in staging/production does not chase the (ignored) self-attested checkbox.
        throw new AppError(
          "UNAUTHENTICATED",
          isHardenedEnv(cfg.appEnv)
            ? "MFA verification is required to accept an invitation. In this environment it must be proven by a valid OIDC ID token that carries an MFA claim (amr/acr); the self-attested confirmation is not accepted."
            : "MFA verification is required to accept an invitation."
        );
      }

      const now = new Date();
      const nowIso = now.toISOString();

      if (claims.kind === "platform") {
        // First Tenant Admin bootstrap invite (platform_tenant_invite -> principal + EMPLOYER_ADMIN + tenant ACTIVE)
        const accepted = await withPlatformAdmin(async (tx) => {
          const invRes = await tx.q(
            `SELECT id, tenant_id, organization_id, email_hash, token_hash, domain_role, status, expires_at
             FROM platform_tenant_invite WHERE id = $1 FOR UPDATE`,
            [claims.inviteId]
          );
          if (!invRes.rowCount || invRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Invitation not found.");
          }
          const inv = invRes.rows[0];
          if (inv.tenant_id !== claims.tenantId || inv.token_hash !== providedTokenHash || inv.email_hash !== providedEmailHash) {
            throw new AppError("FORBIDDEN", "Invitation verification failed.");
          }
          if (inv.status !== "PENDING") {
            throw new AppError("CONFLICT", `Invitation cannot be reused (status: ${inv.status}).`);
          }
          if (new Date(inv.expires_at).getTime() <= now.getTime()) {
            await tx.q(`UPDATE platform_tenant_invite SET status = $1, revoked_at = now(), version = version + 1 WHERE id = $2`, ["EXPIRED", inv.id]);
            throw new AppError("CONFLICT", "Invitation link has expired.");
          }

          const tenantRes = await tx.q(`SELECT state FROM tenant WHERE id = $1 FOR UPDATE`, [inv.tenant_id]);
          assertTenantAcceptsMembers(tenantRes.rows[0]?.state);

          // Create or locate principal
          const existingP = await tx.q(`SELECT id FROM principal WHERE tenant_id = $1 AND external_subject = $2`, [inv.tenant_id, resolvedSubject]);
          let principalId = existingP.rows[0]?.id as string | undefined;
          if (!principalId) {
            principalId = crypto.randomUUID();
            await tx.q(
              `INSERT INTO principal (id, tenant_id, external_subject, kind) VALUES ($1, $2, $3, $4)`,
              [principalId, inv.tenant_id, resolvedSubject, "USER"]
            );
          }

          const membershipId = crypto.randomUUID();
          await tx.q(
            `INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [membershipId, inv.tenant_id, principalId, inv.organization_id, "EMPLOYER_ADMIN", nowIso]
          );

          await tx.q(
            `UPDATE platform_tenant_invite SET status = $1, accepted_at = now(), version = version + 1 WHERE id = $2`,
            ["ACCEPTED", inv.id]
          );

          // Transition tenant INVITED/PROVISIONED -> ACTIVE
          await tx.q(
            `UPDATE tenant SET state = $1, version = version + 1 WHERE id = $2`,
            ["ACTIVE", inv.tenant_id]
          );

          await tx.q(
            `INSERT INTO platform_audit_event (id, operator, role, action, target_type, target_id, reason, details, step_up_verified)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              crypto.randomUUID(),
              resolvedSubject,
              "EMPLOYER_ADMIN",
              "tenant.bootstrap_invite.accepted",
              "platform_tenant_invite",
              inv.id,
              "First Tenant Admin accepted bootstrap invitation with MFA",
              JSON.stringify({ tenantId: inv.tenant_id, membershipId, domainRole: "EMPLOYER_ADMIN", mfaVerified: true }),
              true
            ]
          );

          return {
            accepted: true,
            kind: "platform" as const,
            invitationId: inv.id,
            tenantId: inv.tenant_id,
            tenantState: "ACTIVE",
            principalId,
            membershipId,
            subject: resolvedSubject,
            domainRole: "EMPLOYER_ADMIN",
            mfaVerified: true,
            acceptedAt: nowIso
          };
        });

        // Establish durable server-side auth_session + HttpOnly cookies for immediate authenticated entry
        const bootSession = await withTenant(accepted.tenantId, async (tx) =>
          createAuthSession(tx, {
            tenantId: accepted.tenantId,
            principalId: accepted.principalId,
            subject: accepted.subject,
            role: accepted.domainRole,
            authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
            mfaVerified: true,
            cfg
          })
        );
        const bootCookieJwt = createSessionCookieToken(
          {
            tenantId: accepted.tenantId,
            subject: accepted.subject,
            role: accepted.domainRole,
            authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
            sessionId: bootSession.id,
            mfaVerified: true
          },
          3600,
          cfg
        );
        const bootCsrf = crypto.randomBytes(24).toString("base64url");
        res.setHeader("Set-Cookie", [
          formatSessionCookie(bootCookieJwt, 3600, cfg),
          formatCsrfCookie(bootCsrf, 3600, cfg)
        ]);
        res.status(200).json({ ...accepted, sessionId: bootSession.id, csrfToken: bootCsrf });
        return;
      }

      // Tenant Admin user invite (tenant_invitation under FORCE RLS)
      const accepted = await withTenant(claims.tenantId, async (tx) => {
        const invRes = await tx.q(
          `SELECT id, tenant_id, organization_id, email_hash, token_hash, external_subject, domain_role, valid_from, valid_to, status, expires_at
           FROM tenant_invitation WHERE id = $1 FOR UPDATE`,
          [claims.inviteId]
        );
        if (!invRes.rowCount || invRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Invitation not found.");
        }
        const inv = invRes.rows[0];
        if (inv.tenant_id !== claims.tenantId || inv.token_hash !== providedTokenHash || inv.email_hash !== providedEmailHash) {
          throw new AppError("FORBIDDEN", "Invitation verification failed.");
        }
        if (inv.status !== "PENDING") {
          throw new AppError("CONFLICT", `Invitation cannot be reused (status: ${inv.status}).`);
        }
        if (new Date(inv.expires_at).getTime() <= now.getTime()) {
          await tx.q(`UPDATE tenant_invitation SET status = $1, revoked_at = now(), version = version + 1 WHERE id = $2`, ["EXPIRED", inv.id]);
          throw new AppError("CONFLICT", "Invitation link has expired.");
        }

        const tenantRes = await tx.q(`SELECT state FROM tenant WHERE id = $1`, [claims.tenantId]);
        assertTenantAcceptsMembers(tenantRes.rows[0]?.state);

        // An invitation pinned to a subject must not hand that identity's session to somebody else's sign-in
        if (input.idToken && inv.external_subject && inv.external_subject !== tokenSubject) {
          throw new AppError("FORBIDDEN", "Invitation is bound to a different sign-in identity.");
        }

        const effectiveSubject = inv.external_subject || resolvedSubject;
        const existingP = await tx.q(`SELECT id FROM principal WHERE external_subject = $1`, [effectiveSubject]);
        let principalId = existingP.rows[0]?.id as string | undefined;
        if (!principalId) {
          principalId = crypto.randomUUID();
          await tx.q(
            `INSERT INTO principal (id, tenant_id, external_subject, kind) VALUES ($1, $2, $3, $4)`,
            [principalId, claims.tenantId, effectiveSubject, "USER"]
          );
        }

        const membershipId = crypto.randomUUID();
        const validFrom = inv.valid_from ? new Date(inv.valid_from).toISOString() : nowIso;
        const validTo = inv.valid_to ? new Date(inv.valid_to).toISOString() : null;
        await tx.q(
          `INSERT INTO effective_membership (id, tenant_id, principal_id, organization_id, domain_role, valid_from, valid_to)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [membershipId, claims.tenantId, principalId, inv.organization_id, inv.domain_role, validFrom, validTo]
        );

        await tx.q(
          `UPDATE tenant_invitation SET status = $1, accepted_at = now(), version = version + 1 WHERE id = $2`,
          ["ACCEPTED", inv.id]
        );

        await tx.q(
          `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            claims.tenantId,
            principalId,
            "WORKPLACE_RISK_ASSESSMENT",
            "tenant.invitation.accept",
            "tenant_invitation",
            inv.id,
            2,
            "SUCCESS",
            JSON.stringify([`role:${inv.domain_role}`, `membership:${membershipId}`, "mfa:verified"])
          ]
        );

        const session = await createAuthSession(tx, {
          tenantId: claims.tenantId,
          principalId,
          subject: effectiveSubject,
          role: inv.domain_role,
          authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
          mfaVerified: true,
          cfg
        });

        return {
          accepted: true,
          kind: "tenant" as const,
          invitationId: inv.id,
          tenantId: claims.tenantId,
          principalId,
          membershipId,
          subject: effectiveSubject,
          domainRole: inv.domain_role,
          validFrom,
          validTo,
          mfaVerified: true,
          acceptedAt: nowIso,
          sessionId: session.id
        };
      });

      const sessionJwt = createSessionCookieToken(
        {
          tenantId: accepted.tenantId,
          subject: accepted.subject,
          role: accepted.domainRole,
          authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
          sessionId: accepted.sessionId,
          mfaVerified: true
        },
        3600,
        cfg
      );
      const csrfToken = crypto.randomBytes(24).toString("base64url");
      res.setHeader("Set-Cookie", [
        formatSessionCookie(sessionJwt, 3600, cfg),
        formatCsrfCookie(csrfToken, 3600, cfg)
      ]);
      res.status(200).json({ ...accepted, csrfToken });
    } catch (err) {
      toErrorResponse(err, res);
    }
  };
  app.post("/api/v2/auth/invitations/accept", handleAcceptInvitation);
  app.post("/api/v2/public/invitations/accept", handleAcceptInvitation);

  // -------------------------------------------------------------
  // Authentication Endpoints (/api/v2/auth)
  // -------------------------------------------------------------

  // Dev-only issuance (like /auth/support-token): minting tokens for arbitrary tenant/subject/role must never be reachable in staging/production
  app.post("/api/v2/auth/token", (req: Request, res: Response) => {
    try {
      if (!isDevTokenEnabled(loadConfig())) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const body = TokenRequestBody.parse(req.body);
      const token = createDevToken(body);
      res.status(200).json({
        token,
        tokenType: "Bearer",
        expiresIn: "8h",
        tenantId: body.tenantId,
        subject: body.subject,
        role: body.role
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Refresh dev authentication token (disabled alongside /api/v2/auth/token outside local/test)
  app.post("/api/v2/auth/refresh", async (req: Request, res: Response) => {
    try {
      if (!isDevTokenEnabled(loadConfig())) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const who = await authenticate(getHeader(req, "authorization"));
      await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const token = createDevToken({
        tenantId: who.tenantId,
        subject: who.subject,
        role: who.role,
        purpose: who.purpose
      });
      res.status(200).json({
        token,
        tokenType: "Bearer",
        expiresIn: "8h",
        tenantId: who.tenantId,
        subject: who.subject,
        role: who.role
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Durable HttpOnly cookie session renewal (works in both OIDC pilot/production and local cookie sessions).
  // Requires valid CSRF header + active non-revoked server-side auth_session within idle/absolute bounds + active membership.
  app.post("/api/v2/auth/session/refresh", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      assertLogoutCsrf(req);

      const cookieToken = readCookieFromHeader(req.headers.cookie, SESSION_COOKIE_NAME);
      if (!cookieToken) {
        throw new AppError("UNAUTHENTICATED", "Active session cookie required to refresh session.");
      }
      // Require double-submit CSRF cookie + header on session refresh (never skip when abate_csrf cookie is omitted)
      const csrfCookie = readCookieFromHeader(req.headers.cookie, CSRF_COOKIE_NAME);
      const csrfHeader = getHeader(req, "x-csrf-token");
      if (!csrfCookie || !csrfHeader || csrfHeader !== csrfCookie) {
        throw new AppError("FORBIDDEN", "CSRF check failed: missing or mismatched X-Csrf-Token header.");
      }
      const session = verifySessionCookieToken(cookieToken, cfg);
      if (!session.sessionId) {
        throw new AppError("UNAUTHENTICATED", "Server-side session identifier missing.");
      }

      const now = new Date();
      const bounds = await validateAndTouchAuthSession(session.tenantId, session.sessionId, now, cfg);
      await resolveActor(session.tenantId, session.subject, now, session.role);

      // Clamp rotated cookie JWT TTL to remaining absolute_expires_at (never extend past server absolute limit)
      const remainingAbsSec = Math.max(1, Math.floor((Date.parse(bounds.absoluteExpiresAt) - now.getTime()) / 1000));
      const ttlSec = Math.min(3600, remainingAbsSec);
      const refreshedJwt = createSessionCookieToken(
        {
          tenantId: session.tenantId,
          subject: session.subject,
          role: session.role,
          authMethod: session.authMethod,
          sessionId: session.sessionId,
          mfaVerified: Boolean(session.mfaVerified),
          authTime: session.authTime ?? null
        },
        ttlSec,
        cfg
      );
      const csrfToken = crypto.randomBytes(24).toString("base64url");
      res.setHeader("Set-Cookie", [
        formatSessionCookie(refreshedJwt, ttlSec, cfg),
        formatCsrfCookie(csrfToken, ttlSec, cfg)
      ]);
      res.status(200).json({
        refreshed: true,
        tenantId: session.tenantId,
        subject: session.subject,
        role: session.role,
        sessionId: session.sessionId,
        expiresIn: `${ttlSec}s`,
        idleExpiresAt: bounds.idleExpiresAt,
        absoluteExpiresAt: bounds.absoluteExpiresAt,
        csrfToken
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Public OIDC discovery metadata (non-secret) so frontend knows whether to render OIDC login
  app.get("/api/v2/auth/oidc/config", (_req: Request, res: Response) => {
    const runtimeCfg = loadConfig();
    res.status(200).json({
      devTokenEnabled: isDevTokenEnabled(runtimeCfg),
      oidcConfigured: Boolean(runtimeCfg.oidcJwksUri || runtimeCfg.oidcJwksJson || runtimeCfg.oidcPublicKeyPem),
      authorizationEndpoint: runtimeCfg.oidcAuthorizationEndpoint || null,
      endSessionEndpoint: runtimeCfg.oidcEndSessionEndpoint || null,
      clientId: runtimeCfg.oidcClientId || null,
      issuer: runtimeCfg.authIssuer,
      audience: runtimeCfg.authAudience,
      scope: "openid profile email",
      pkceRequired: true,
      pkceMethod: "S256",
      mfaPolicy: runtimeCfg.oidcMfaPolicy,
      idleTimeoutSeconds: runtimeCfg.sessionIdleTimeoutSeconds,
      absoluteTimeoutSeconds: runtimeCfg.sessionAbsoluteTimeoutSeconds,
      appEnv: runtimeCfg.appEnv,
      actionProviderMode: isLiveActionProviderEnabled() ? "live" : "simulation"
    });
  });

  // Exchange OIDC PKCE authorization code or verified OIDC JWT into an HttpOnly abate_session cookie
  // Creates a durable server-side auth_session with fresh jti (session fixation protection), idle/absolute timeouts,
  // MFA verification for admins (or all users when OIDC_MFA_POLICY=all), and active-membership binding.
  app.post("/api/v2/auth/oidc/exchange", async (req: Request, res: Response) => {
    try {
      const runtimeCfg = loadConfig();
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const code = typeof body.code === "string" ? body.code : "";
      const codeVerifier = typeof body.codeVerifier === "string" ? body.codeVerifier : "";
      const redirectUri = typeof body.redirectUri === "string" ? body.redirectUri : runtimeCfg.clientUrl;
      const codeChallenge = typeof body.codeChallenge === "string" ? body.codeChallenge : "";
      const directJwt = typeof body.idToken === "string"
        ? body.idToken
        : typeof body.token === "string"
          ? body.token
          : "";

      if (codeChallenge && (!codeVerifier || !verifyPkceS256(codeVerifier, codeChallenge))) {
        throw new AppError("UNAUTHENTICATED", "PKCE verification failed.");
      }

      let rawOidcJwt = directJwt;
      let refreshToken: string | null = null;
      if (code) {
        if (!codeVerifier) {
          throw new AppError("VALIDATION", "PKCE codeVerifier is required for authorization code exchange.");
        }
        const exchanged = await exchangeOidcAuthorizationCodeDetailed({
          code,
          codeVerifier,
          redirectUri,
          cfg: runtimeCfg
        });
        rawOidcJwt = exchanged.idToken;
        refreshToken = exchanged.refreshToken;
      }

      if (!rawOidcJwt) {
        throw new AppError("VALIDATION", "Provide an OIDC authorization code + codeVerifier or an OIDC JWT.");
      }

      const claims = await verifyOidcJwt(rawOidcJwt, { cfg: runtimeCfg });
      const identity = extractTenantClaimsFromOidc(claims, runtimeCfg);
      const mfaVerified = hasOidcMfaClaim(claims);
      const authTime = typeof claims.auth_time === "number" ? claims.auth_time : null;

      // Enforce MFA for admins (EMPLOYER_ADMIN) always, or for all users when OIDC_MFA_POLICY=all
      const requiresMfa = identity.role === "EMPLOYER_ADMIN" || runtimeCfg.oidcMfaPolicy === "all";
      if (requiresMfa && !mfaVerified) {
        throw new AppError("UNAUTHENTICATED", "MFA verification (amr/acr claim) is required for this account.");
      }

      // Bind tenant to active effective membership before minting a session cookie (safe uniform 403 on foreign/missing tenant)
      let actor;
      try {
        actor = await resolveActor(identity.tenantId, identity.subject, new Date(), identity.role);
      } catch (err: any) {
        if (err instanceof AppError && err.code === "FORBIDDEN") {
          throw new AppError("FORBIDDEN", "You do not have access to this workspace.");
        }
        throw err;
      }

      // If caller already had a session cookie, revoke it to prevent session fixation
      const priorCookie = readCookieFromHeader(req.headers.cookie, SESSION_COOKIE_NAME);
      if (priorCookie) {
        try {
          const prior = verifySessionCookieToken(priorCookie, runtimeCfg);
          if (prior.sessionId) {
            await revokeAuthSession(prior.tenantId, prior.sessionId, "SESSION_ROTATED");
          }
        } catch {
          // ignore stale prior cookie
        }
      }

      const remainingSec = typeof claims.exp === "number"
        ? Math.max(60, Math.min(3600, Math.floor(claims.exp - Date.now() / 1000)))
        : 3600;

      const session = await withTenant(identity.tenantId, async (tx) => {
        const created = await createAuthSession(tx, {
          tenantId: identity.tenantId,
          principalId: actor.principalId,
          subject: identity.subject,
          role: identity.role,
          authMethod: "oidc",
          mfaVerified,
          refreshToken,
          cfg: runtimeCfg
        });
        await tx.q(
          `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            identity.tenantId,
            actor.principalId,
            "WORKPLACE_RISK_ASSESSMENT",
            "auth.oidc.login",
            "auth_session",
            created.id,
            1,
            "SUCCESS",
            JSON.stringify([`role:${identity.role}`, `mfa:${mfaVerified}`])
          ]
        );
        return created;
      });

      const sessionJwt = createSessionCookieToken(
        {
          tenantId: identity.tenantId,
          subject: identity.subject,
          role: identity.role,
          authMethod: "oidc",
          sessionId: session.id,
          mfaVerified,
          authTime
        },
        remainingSec,
        runtimeCfg
      );
      const csrfToken = crypto.randomBytes(24).toString("base64url");

      res.setHeader("Set-Cookie", [
        formatSessionCookie(sessionJwt, remainingSec, runtimeCfg),
        formatCsrfCookie(csrfToken, remainingSec, runtimeCfg)
      ]);
      res.status(200).json({
        authenticated: true,
        sessionId: session.id,
        tenantId: identity.tenantId,
        subject: identity.subject,
        role: identity.role,
        mfaVerified,
        expiresIn: `${remainingSec}s`,
        idleExpiresAt: session.idleExpiresAt,
        absoluteExpiresAt: session.absoluteExpiresAt,
        csrfToken,
        authMethod: "oidc"
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List tenants where the authenticated principal has an active membership (auto-skip for 1, chooser for >1, empty -> access-denied)
  app.get("/api/v2/auth/tenants", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const nowMs = Date.now();

      const items = await withPlatformAdmin(async (tx) => {
        const tRes = await tx.q(`SELECT id, name, region, state FROM tenant`);
        const tMap = new Map(tRes.rows.map((t: any) => [t.id, t]));
        const pRes = await tx.q(`SELECT id, tenant_id, external_subject, active FROM principal`);
        const matchingPrincipals = pRes.rows.filter(
          (p: any) => p.external_subject === who.subject && p.active !== false
        );

        const out: Array<{ id: string; tenantId: string; name: string; region: string; state: string; roles: string[] }> = [];
        for (const p of matchingPrincipals) {
          const tenant: any = tMap.get(p.tenant_id);
          if (!tenant || tenant.state === "SUSPENDED") continue;
          const mRes = await tx.q(
            `SELECT principal_id, domain_role, valid_from, valid_to FROM effective_membership WHERE tenant_id = $1`,
            [p.tenant_id]
          );
          const activeRoles = mRes.rows
            .filter((m: any) => {
              if (m.principal_id !== p.id) return false;
              const fromMs = new Date(m.valid_from).getTime();
              const toMs = m.valid_to ? new Date(m.valid_to).getTime() : Infinity;
              return fromMs <= nowMs && nowMs < toMs;
            })
            .map((m: any) => String(m.domain_role));
          if (activeRoles.length === 0) continue;
          out.push({
            id: tenant.id,
            tenantId: tenant.id,
            name: tenant.name,
            region: tenant.region,
            state: tenant.state || "ACTIVE",
            roles: Array.from(new Set(activeRoles))
          });
        }
        return out;
      });

      res.status(200).json({
        subject: who.subject,
        currentTenantId: who.tenantId,
        items,
        tenants: items,
        autoSelect: items.length === 1,
        autoSkip: items.length === 1,
        defaultTenantId: items.length === 1 ? items[0].id : null
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Switch active tenant (validates active membership in target tenant, refuses foreign/missing identically with 404, rotates session jti)
  app.post("/api/v2/auth/select-tenant", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const who = await authenticate(getHeader(req, "authorization"));
      const { tenantId } = SelectTenantBody.parse(req.body);

      let targetActor;
      try {
        targetActor = await resolveActor(tenantId, who.subject, new Date());
      } catch {
        // Safe error parity: foreign tenant and nonexistent tenant return identical 404 NOT_FOUND
        throw new AppError("NOT_FOUND", "Not found.");
      }

      const targetRole = targetActor.memberships[0]?.domain_role || who.role;

      // Rotate session (revoke prior session id to prevent fixation), keeping its absolute expiry
      const prior = who.sessionId
        ? await validateAndTouchAuthSession(who.tenantId, who.sessionId, new Date(), cfg)
        : null;
      if (who.sessionId) {
        await revokeAuthSession(who.tenantId, who.sessionId, "TENANT_SWITCH");
      }

      const newSession = await withTenant(tenantId, async (tx) => {
        const created = await createAuthSession(tx, {
          tenantId,
          principalId: targetActor.principalId,
          subject: who.subject,
          role: targetRole,
          authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
          mfaVerified: Boolean(who.mfaVerified),
          notAfter: prior?.absoluteExpiresAt,
          cfg
        });
        await tx.q(
          `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            tenantId,
            targetActor.principalId,
            who.purpose,
            "auth.select_tenant",
            "auth_session",
            created.id,
            1,
            "SUCCESS",
            JSON.stringify([`role:${targetRole}`])
          ]
        );
        return created;
      });

      const ttlSec = Math.min(3600, Math.max(1, Math.floor((Date.parse(newSession.absoluteExpiresAt) - Date.now()) / 1000)));
      const sessionJwt = createSessionCookieToken(
        {
          tenantId,
          subject: who.subject,
          role: targetRole,
          authMethod: isDevTokenEnabled(cfg) ? "dev" : "oidc",
          sessionId: newSession.id,
          mfaVerified: Boolean(who.mfaVerified)
        },
        ttlSec,
        cfg
      );
      const csrfToken = crypto.randomBytes(24).toString("base64url");

      res.setHeader("Set-Cookie", [
        formatSessionCookie(sessionJwt, ttlSec, cfg),
        formatCsrfCookie(csrfToken, ttlSec, cfg)
      ]);
      res.status(200).json({
        selected: true,
        tenantId,
        role: targetRole,
        sessionId: newSession.id,
        csrfToken
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Terminate session: CSRF check, allow-listed redirect check, server-side revocation, audit event,
  // optional RP-initiated IdP end-session URL, and cookie clearing.
  app.post("/api/v2/auth/logout", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      assertLogoutCsrf(req);

      const rawBody = req.body && typeof req.body === "object" && Object.keys(req.body).length > 0
        ? LogoutBody.parse(req.body)
        : {};
      const redirectUri = rawBody.postLogoutRedirectUri
        ? resolveSafeLogoutRedirect(rawBody.postLogoutRedirectUri, cfg)
        : resolveSafeLogoutRedirect(null, cfg);
      const endSessionUrl = buildRpInitiatedLogoutUrl(redirectUri, cfg);

      const revokedSessions = await revokeSessionsFromRequestCookies(req, cfg, Boolean(endSessionUrl));

      res.setHeader("Set-Cookie", [
        formatClearSessionCookie(cfg),
        formatClearCsrfCookie(cfg),
        ...formatClearAdminSessionCookies(cfg)
      ]);

      const wantsPayload = Boolean(
        rawBody.postLogoutRedirectUri ||
        req.query.returnUrl === "1" ||
        (rawBody.rpInitiated && Boolean(endSessionUrl))
      );
      if (wantsPayload) {
        res.status(200).json({
          loggedOut: true,
          revokedSessions,
          redirectUri,
          endSessionUrl
        });
        return;
      }

      res.status(204).send();
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Sign out everywhere: revokes ALL active server sessions and refresh tokens for the authenticated principal
  app.post("/api/v2/auth/logout-all", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      assertLogoutCsrf(req);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const revokedSessions = await revokeAllSubjectSessions(who.tenantId, who.subject, "USER_LOGOUT_ALL");
      await withTenant(who.tenantId, async (tx) => {
        await tx.q(
          `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            who.tenantId,
            actor.principalId,
            who.purpose,
            "auth.logout_all",
            "principal",
            actor.principalId,
            1,
            "SUCCESS",
            JSON.stringify([`revoked_sessions:${revokedSessions}`])
          ]
        );
      });

      const redirectUri = resolveSafeLogoutRedirect(null, cfg);
      const endSessionUrl = buildRpInitiatedLogoutUrl(redirectUri, cfg);

      res.setHeader("Set-Cookie", [
        formatClearSessionCookie(cfg),
        formatClearCsrfCookie(cfg),
        ...formatClearAdminSessionCookies(cfg)
      ]);
      res.status(200).json({
        loggedOut: true,
        scope: "ALL_SESSIONS",
        revokedSessions,
        redirectUri,
        endSessionUrl
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // ZAB-WEB-URL-001 Section 14: /auth/logout (POST only; GET refused with 405)
  app.get("/auth/logout", (_req: Request, res: Response) => {
    res.setHeader("Allow", "POST");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.status(405).json({ code: "VALIDATION", message: "Sign out requires HTTP POST.", requestId: res.locals.requestId || "" });
  });
  app.post("/auth/logout", async (req: Request, res: Response) => {
    try {
      assertLogoutCsrf(req);
      const cfg = loadConfig();
      const revokedSessions = await revokeSessionsFromRequestCookies(req, cfg, false);
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.setHeader("Set-Cookie", [
        formatClearSessionCookie(cfg),
        formatClearCsrfCookie(cfg),
        ...formatClearAdminSessionCookies(cfg)
      ]);
      res.status(200).json({ loggedOut: true, scope: "CURRENT_SESSION", revokedSessions });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Principal Profile, Server-Driven Allowed Navigations & Allowed Actions (Guide §D.1 / §F.1 / Completion Plan §7.1)
  app.get("/api/v2/me", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const tenant = await getTenant({ who, actor });
      const sectorProfile = await withTenant(who.tenantId, async (tx) => resolveTenantSectorProfile(tx, who.tenantId));

      const effectiveRoles = new Set<string>([
        ...(who.role ? [who.role] : []),
        ...actor.memberships.map((m: any) => String(m.domain_role))
      ]);
      const isReadOnlyRole =
        !effectiveRoles.has("RISK_OWNER") &&
        !effectiveRoles.has("EMPLOYER_ADMIN") &&
        !effectiveRoles.has("APPROVER") &&
        !effectiveRoles.has("REVIEWER") &&
        !effectiveRoles.has("IMPLEMENTATION_OWNER") &&
        !effectiveRoles.has("DPO") &&
        !effectiveRoles.has("PRIVACY_OFFICER") &&
        (effectiveRoles.has("VIEWER") || effectiveRoles.has("WORKER_REP") || effectiveRoles.has("EMPLOYEE") || effectiveRoles.has("MEMBER"));

      const allowedActions = computeAllowedActions(actor, who.role, who.purpose);

      const allowedNav: string[] = [
        "DASHBOARD",
        "ORGANIZATIONS",
        "COHORT_ANALYTICS",
        "HAZARD_CONTROL",
        "AUDIT",
        "VERIFIER",
        "CONSTITUTIONAL",
        "HELP_DOCS"
      ];

      if (sectorProfile.sectorKey !== "GENERIC") {
        allowedNav.push("SECTOR_PACK");
        if (sectorProfile.sectorKey === "LEGAL") {
          // deprecated alias of SECTOR_PACK, kept for one release for older clients
          allowedNav.push("LEGAL_PRACTICE");
        }
      }

      if (!isReadOnlyRole) {
        allowedNav.push("INGESTION", "RETENTION", "POLICY_SECTOR", "BOUNDED_AI", "OUTCOMES", "ISOLATION", "OUTBOX", "OPS");
      }

      if (
        allowedActions.includes("tenant.users.manage") ||
        allowedActions.includes("tenant.users.read") ||
        effectiveRoles.has("EMPLOYER_ADMIN")
      ) {
        allowedNav.push("TENANT_ADMIN");
      }

      res.status(200).json({
        principalId: actor.principalId,
        tenantId: who.tenantId,
        tenantName: tenant.name,
        displayTimezone: tenant.display_timezone || "Europe/London",
        subject: who.subject,
        purpose: who.purpose,
        role: who.role,
        memberships: actor.memberships.map((m: any) => ({
          organizationId: m.organization_id,
          domainRole: m.domain_role
        })),
        allowedNav,
        allowedActions
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Domain S01: Tenancy and Organization Endpoints (/api/v2)
}
