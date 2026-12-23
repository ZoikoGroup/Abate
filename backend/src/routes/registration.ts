// backend/src/routes/registration.ts
// Approval-based Pilot Registration, Email Verification, Admin Review Queue & Atomic Provisioning,
// Versioned Legal Terms Acceptance, Guided 8-Step Tenant Onboarding Wizard,
// Account Active Sessions, and Tenant Offboarding Requests.
//
// Security & Privacy Rules:
// - Public intake runs ONLY via `withPublicIntake` (`abate_public_intake` insert-only DB role).
// - Public intake NEVER creates a tenant and NEVER reveals whether an email/account already exists.
// - `self_serve_signup` stays OFF by default for pilot.
// - Verification & invitation tokens are stored hashed (SHA-256), single-use, short-lived, never logged.
// - Ingestion stays refused until `tenant_onboarding.status = 'COMPLETED'` and all 3 legal docs are accepted.
// - Platform Admin NEVER becomes a member of a customer tenant.

import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { loadConfig, isDevTokenEnabled, isHardenedEnv } from "../platform/config";
import { toErrorResponse, AppError } from "../platform/errors";
import { sha256Hex } from "../platform/canonical";
import { runCommand, computeRequestHash } from "../platform/command";
import { withPublicIntake, withPlatformAdmin, withTenant } from "../platform/db/with-tenant";
import {
  authenticateSuperAdminRequest,
  assertStepUpRecent,
  maskSubjectIdentifier
} from "../domains/support";
import { authenticate, resolveActor, authorize } from "../domains/tenant/auth";
import {
  signInviteToken,
  hashInviteEmail,
  hashToken
} from "../platform/session-store";
import {
  CSRF_COOKIE_NAME,
  formatClearCsrfCookie,
  formatClearSessionCookie,
  readCookieFromHeader
} from "../platform/oidc";
import { sendAccessVerificationEmail, sendInviteEmail } from "../platform/mailer";
import { getSectorMapping, BASELINE_SECTOR_KEY } from "../domains/lifecycle/sector-registry";
import { SECTOR_KEY_PATTERN } from "../domains/lifecycle/sector-pack";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import { parseLimit } from "./helpers";
import { getHeader } from "./helpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toNullableUuid = (val: string | null | undefined): string | null =>
  val && UUID_RE.test(val) ? val : null;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "yopmail.com",
  "trashmail.com",
  "sharklasers.com",
  "throwaway.email",
  "getnada.com"
]);

export const ONBOARDING_REQUIRED_STEPS = [
  "org_profile",
  "sector_vocabulary",
  "invite_roles",
  "connect_source",
  "demand_windows",
  "notices_checklist",
  "retention_placeholders",
  "review_activate"
] as const;

export const REQUIRED_LEGAL_DOC_TYPES = [
  "TERMS_OF_SERVICE",
  "DPA",
  "PRIVACY_NOTICE"
] as const;

// Dedicated public-intake rate limiter (by IP and by hashed work email)
interface IntakeBucket {
  start: number;
  count: number;
}
const intakeBuckets = new Map<string, IntakeBucket>();
let intakeLimitOverride: { ipPerWindow?: number; emailPerWindow?: number; windowMs?: number } | null = null;
let verifyLimitOverride: { ipPerWindow?: number; perRequest?: number; windowMs?: number } | null = null;

export function resetPublicIntakeRateLimits(): void {
  intakeBuckets.clear();
  intakeLimitOverride = null;
  verifyLimitOverride = null;
}

export function setPublicIntakeRateLimitsForTest(override: { ipPerWindow?: number; emailPerWindow?: number; windowMs?: number } | null): void {
  intakeLimitOverride = override;
  intakeBuckets.clear();
}

export function setVerifyAttemptLimitsForTest(override: { ipPerWindow?: number; perRequest?: number; windowMs?: number } | null): void {
  verifyLimitOverride = override;
  intakeBuckets.clear();
}

function consumeIntakeBucket(key: string, limit: number, windowMs: number, now: number): { allowed: boolean; retryAfterSec: number } {
  let b = intakeBuckets.get(key);
  if (!b || now - b.start >= windowMs) {
    b = { start: now, count: 0 };
    intakeBuckets.set(key, b);
  }
  b.count++;
  if (b.count > limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() || "";
  return !domain || DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

// Strict schema: admin contact details only; never accepts workforce/employee fields.
const PublicAccessRequestBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  workEmail: z.string().trim().email().max(180),
  organisationName: z.string().trim().min(2).max(160),
  jobTitle: z.string().trim().min(2).max(120),
  sizeBand: z.enum(["10-49", "50-249", "250-999", "1000+"]),
  sectorInterest: z.enum(["GENERIC", "LEGAL", "OTHER"]),
  otherSectorNote: z.string().trim().max(120).optional(),
  country: z.string().trim().min(2).max(80),
  regionInterest: z.enum(["eu-west-2", "eu-central-1", "us-east-1", "ap-southeast-2"]).default("eu-west-2"),
  message: z.string().trim().max(800).optional(),
  consentPrivacy: z.literal(true),
  consentContact: z.literal(true),
  noEmployeeDataConfirmed: z.literal(true),
  // Honeypot field: must remain empty for legitimate human submissions
  website: z.string().max(200).optional()
}).strict();

const ConfirmEmailVerificationBody = z.object({
  token: z.string().trim().min(20).max(512)
}).strict();

const ResendEmailVerificationBody = z.object({
  workEmail: z.string().trim().email().max(180),
  website: z.string().max(200).optional()
}).strict();

const PublicInquiryBody = z.object({
  sourcePath: z.string().trim().min(1).max(200),
  category: z.enum(["CONTACT", "DATA_RIGHTS", "SECURITY_REVIEW", "SUPPORT", "CONSULTATION", "OTHER"]).default("CONTACT"),
  email: z.string().trim().email().max(180).optional(),
  organizationName: z.string().trim().min(2).max(160).optional(),
  notes: z.string().trim().min(5).max(2000),
  noEmployeeDataConfirmed: z.literal(true),
  website: z.string().max(200).optional()
}).strict();

const UpdatePublicInquiryStatusBody = z.object({
  status: z.enum(["REVIEWED", "CLOSED"]),
  reason: z.string().trim().min(5).max(500)
}).strict();

const ApproveAccessRequestBody = z.object({
  reason: z.string().trim().min(5).max(500),
  region: z.string().trim().min(2).max(40).optional(),
  sectorKey: z.string().regex(SECTOR_KEY_PATTERN).optional(),
  jurisdictionConfigRef: z.string().trim().max(120).optional(),
  inviteExpiresInHours: z.number().int().min(24).max(72).default(48)
}).strict();

const ReviewAccessRequestBody = z.object({
  reason: z.string().trim().min(5).max(500)
}).strict();

const TermsAcceptanceBody = z.object({
  termsVersionId: z.string().uuid()
}).strict();

const OnboardingSaveBody = z.object({
  currentStep: z.number().int().min(1).max(8),
  stepsCompleted: z.record(z.string(), z.boolean()).default({})
}).strict();

const OffboardingRequestBody = z.object({
  reason: z.string().trim().min(5).max(500)
}).strict();

// Test-only atomic rollback hook (never active outside test mode)
let failProvisioningHookForTest: (() => void) | null = null;
export function setFailProvisioningHookForTest(fn: (() => void) | null): void {
  failProvisioningHookForTest = fn;
}

function assertLaunchedOrBaselineSector(sectorKey: string) {
  const pack = getSectorMapping(sectorKey);
  if (!pack) {
    throw new AppError("VALIDATION", `Unknown sector pack '${sectorKey}'.`);
  }
  if (pack.status !== "BASELINE" && pack.status !== "LAUNCHED") {
    throw new AppError(
      "FORBIDDEN",
      `Sector pack '${sectorKey}' is '${pack.status.toLowerCase()}' (preview, not enabled) and cannot be enabled.`
    );
  }
  return pack;
}

function requireIdempotencyKey(req: Request): string {
  const key = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key");
  if (!key) {
    throw new AppError(
      "VALIDATION",
      "Header 'Idempotency-Key' is required for this state-changing operation.",
      undefined,
      undefined,
      ["Idempotency-Key"]
    );
  }
  return key;
}

export function registerRegistrationRoutes(app: Express): void {
  // -------------------------------------------------------------
  // 1. POST /api/v2/public/access-requests
  // Insert-only DB role (`abate_public_intake`), honeypot, disposable-email block,
  // IP + email rate limit, identical 202 response for known and unknown emails.
  // -------------------------------------------------------------
  app.post("/api/v2/public/access-requests", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const minResponseMs = loadConfig().appEnv === "test" ? 15 : 40;
    const padTiming = async () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed < minResponseMs) {
        await new Promise((r) => setTimeout(r, minResponseMs - elapsed));
      }
    };

    try {
      const cfg = loadConfig();
      const input = PublicAccessRequestBody.parse(req.body);

      // Honeypot check: refuse automated bot fills without persisting anything
      if (input.website && input.website.trim().length > 0) {
        throw new AppError("VALIDATION", "Submission could not be accepted.");
      }

      // Disposable email domain check
      if (isDisposableEmail(input.workEmail)) {
        throw new AppError(
          "VALIDATION",
          "Please use an organization work email address (disposable email domains are not accepted).",
          undefined,
          undefined,
          ["workEmail"]
        );
      }

      const normalizedEmail = input.workEmail.trim().toLowerCase();
      const emailHash = sha256Hex(`access_request:${cfg.pseudonymSecret}:${normalizedEmail}`);
      const ip = (req.ip || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
      const ipHash = sha256Hex(`intake_ip:${cfg.pseudonymSecret}:${ip}`);

      // Rate limit by hashed IP and hashed email
      const windowMs = intakeLimitOverride?.windowMs ?? 15 * 60 * 1000;
      const ipLimit = intakeLimitOverride?.ipPerWindow ?? (cfg.appEnv === "test" ? 30 : 10);
      const emailLimit = intakeLimitOverride?.emailPerWindow ?? (cfg.appEnv === "test" ? 10 : 3);
      const nowMs = Date.now();

      const ipCheck = consumeIntakeBucket(`intake:ip:${ipHash}`, ipLimit, windowMs, nowMs);
      if (!ipCheck.allowed) {
        res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many access requests from this network. Please wait and try again.",
          retryAfterSeconds: ipCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }
      const emailCheck = consumeIntakeBucket(`intake:email:${emailHash}`, emailLimit, windowMs, nowMs);
      if (!emailCheck.allowed) {
        res.setHeader("Retry-After", String(emailCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many access requests for this email address. Please wait and try again.",
          retryAfterSeconds: emailCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      const accessRequestId = crypto.randomUUID();
      const tokenId = crypto.randomUUID();
      const rawVerifyToken = crypto.randomBytes(32).toString("base64url");
      const verifyTokenHash = sha256Hex(rawVerifyToken);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 minutes
      const retainUntil = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(); // 90-day placeholder retention
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || null;

      const sectorStored =
        input.sectorInterest === "OTHER" && input.otherSectorNote
          ? `OTHER:${input.otherSectorNote.trim()}`
          : input.sectorInterest;

      let inserted = true;
      try {
        // Strictly insert-only DB role: this route CANNOT SELECT from access_request
        await withPublicIntake(async (tx) => {
          await tx.q(
            `INSERT INTO access_request (
               id, full_name, work_email, work_email_hash, organisation_name, job_title,
               size_band, sector_interest, country, region_interest, message,
               consent_privacy, consent_contact, no_employee_data_confirmed,
               idempotency_key, retain_until
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
            [
              accessRequestId,
              input.fullName,
              normalizedEmail,
              emailHash,
              input.organisationName,
              input.jobTitle,
              input.sizeBand,
              sectorStored,
              input.country,
              input.regionInterest,
              input.message ?? null,
              true,
              true,
              true,
              idempotencyKey,
              retainUntil
            ]
          );

          await tx.q(
            `INSERT INTO email_verification_token (id, access_request_id, token_hash, expires_at)
             VALUES ($1, $2, $3, $4)`,
            [tokenId, accessRequestId, verifyTokenHash, expiresAt]
          );
        });
      } catch (dbErr: any) {
        // Duplicate Idempotency-Key returns the identical 202 response without enumeration
        if (dbErr?.code === "23505") {
          inserted = false;
        } else {
          throw dbErr;
        }
      }

      if (inserted) {
        void sendAccessVerificationEmail({
          to: normalizedEmail,
          fullName: input.fullName,
          organisationName: input.organisationName,
          verificationToken: rawVerifyToken,
          expiresAt
        });
      }

      await padTiming();

      // Strictly opt-in header ONLY in APP_ENV=test when automated test suite explicitly asks for it
      // (never emitted in local, staging, or production, and never returned in response body).
      if (inserted && cfg.appEnv === "test" && isDevTokenEnabled(cfg) && getHeader(req, "x-abate-test-echo-token") === "1") {
        res.setHeader("X-Abate-Dev-Verify-Token", rawVerifyToken);
      }

      // Uniform 202 Accepted body: identical whether email is known, new, or duplicate.
      res.status(202).json({
        accepted: true,
        nextStep: "CHECK_EMAIL",
        message: "If your work email is eligible for pilot access, we have sent a verification code. Check your email to continue.",
        requestId: res.locals.requestId || null
      });
    } catch (err) {
      await padTiming();
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 2. POST /api/v2/public/email-verification/confirm
  // Token strictly in JSON body (never URL), hashed lookup, single-use, short expiry.
  // Enforces per-IP and per-request brute-force attempt limits (429 + Retry-After).
  // Verification codes are never logged in any environment.
  // -------------------------------------------------------------
  app.post("/api/v2/public/email-verification/confirm", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const ip = (req.ip || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
      const ipHash = sha256Hex(`verify_ip:${cfg.pseudonymSecret}:${ip}`);
      const nowMs = Date.now();
      const windowMs = verifyLimitOverride?.windowMs ?? 15 * 60 * 1000;
      const ipLimit = verifyLimitOverride?.ipPerWindow ?? (cfg.appEnv === "test" ? 25 : 10);
      const perReqLimit = verifyLimitOverride?.perRequest ?? 5;

      const ipCheck = consumeIntakeBucket(`verify:ip:${ipHash}`, ipLimit, windowMs, nowMs);
      if (!ipCheck.allowed) {
        res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many verification attempts from this network. Please wait and try again.",
          retryAfterSeconds: ipCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      const input = ConfirmEmailVerificationBody.parse(req.body);
      const tokenHash = sha256Hex(input.token);

      const tokCheck = consumeIntakeBucket(`verify:tok:${tokenHash}`, perReqLimit, windowMs, nowMs);
      if (!tokCheck.allowed) {
        res.setHeader("Retry-After", String(tokCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many verification attempts for this request. Please request a new verification code.",
          retryAfterSeconds: tokCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      const now = new Date();
      let requestRateLimited: { retryAfterSec: number } | null = null;

      await withPlatformAdmin(async (tx) => {
        const tRes = await tx.q(
          `SELECT id, access_request_id, expires_at, used_at FROM email_verification_token WHERE token_hash = $1`,
          [tokenHash]
        );
        if (!tRes.rowCount || tRes.rowCount === 0) {
          throw new AppError("VALIDATION", "Verification code is invalid, expired, or has already been used.");
        }
        const tok = tRes.rows[0];
        const reqCheck = consumeIntakeBucket(`verify:req:${tok.access_request_id}`, perReqLimit, windowMs, nowMs);
        if (!reqCheck.allowed) {
          requestRateLimited = { retryAfterSec: reqCheck.retryAfterSec };
          return;
        }
        if (tok.used_at) {
          throw new AppError("CONFLICT", "Verification code has already been used.");
        }
        if (new Date(tok.expires_at).getTime() <= now.getTime()) {
          throw new AppError("CONFLICT", "Verification code has expired. Please submit a new access request.");
        }

        const updTok = await tx.q(
          `UPDATE email_verification_token SET used_at = now() WHERE id = $1 AND used_at IS NULL`,
          [tok.id]
        );
        if (!updTok.rowCount || updTok.rowCount === 0) {
          throw new AppError("CONFLICT", "Verification code has already been used.");
        }

        await tx.q(
          `UPDATE access_request SET status = $1, email_verified_at = now(), updated_at = now() WHERE id = $2`,
          ["VERIFIED", tok.access_request_id]
        );
      });

      if (requestRateLimited) {
        const rl = requestRateLimited as { retryAfterSec: number };
        res.setHeader("Retry-After", String(rl.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many verification attempts for this request. Please request a new verification code.",
          retryAfterSeconds: rl.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      res.status(200).json({
        verified: true,
        status: "VERIFIED",
        message: "Email verified. Our onboarding team will review your pilot access request."
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 2b. POST /api/v2/public/email-verification/resend
  // Rotates verification token for the latest unverified access request matching workEmail.
  // Enforces IP + email rate limits, timing padding, and identical 202 response to prevent enumeration.
  // -------------------------------------------------------------
  app.post("/api/v2/public/email-verification/resend", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const minResponseMs = loadConfig().appEnv === "test" ? 15 : 40;
    const padTiming = async () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed < minResponseMs) {
        await new Promise((r) => setTimeout(r, minResponseMs - elapsed));
      }
    };

    try {
      const cfg = loadConfig();
      const input = ResendEmailVerificationBody.parse(req.body);

      if (input.website && input.website.trim().length > 0) {
        throw new AppError("VALIDATION", "Submission could not be accepted.");
      }

      const normalizedEmail = input.workEmail.trim().toLowerCase();
      const emailHash = sha256Hex(`access_request:${cfg.pseudonymSecret}:${normalizedEmail}`);
      const ip = (req.ip || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
      const ipHash = sha256Hex(`resend_ip:${cfg.pseudonymSecret}:${ip}`);

      const windowMs = intakeLimitOverride?.windowMs ?? 15 * 60 * 1000;
      const ipLimit = intakeLimitOverride?.ipPerWindow ?? (cfg.appEnv === "test" ? 30 : 10);
      const emailLimit = intakeLimitOverride?.emailPerWindow ?? (cfg.appEnv === "test" ? 10 : 3);
      const nowMs = Date.now();

      const ipCheck = consumeIntakeBucket(`resend:ip:${ipHash}`, ipLimit, windowMs, nowMs);
      if (!ipCheck.allowed) {
        res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many resend attempts from this network. Please wait and try again.",
          retryAfterSeconds: ipCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }
      const emailCheck = consumeIntakeBucket(`resend:email:${emailHash}`, emailLimit, windowMs, nowMs);
      if (!emailCheck.allowed) {
        res.setHeader("Retry-After", String(emailCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many resend attempts for this email address. Please wait and try again.",
          retryAfterSeconds: emailCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }

      let issuedRawToken: string | null = null;
      await withPlatformAdmin(async (tx) => {
        const reqRes = await tx.q(
          `SELECT id, full_name, organisation_name FROM access_request WHERE work_email_hash = $1 AND status = $2 ORDER BY created_at DESC LIMIT 1`,
          [emailHash, "PENDING_VERIFICATION"]
        );
        if (!reqRes.rowCount || reqRes.rowCount === 0) return;

        const target = reqRes.rows[0];
        const rawVerifyToken = crypto.randomBytes(32).toString("base64url");
        const verifyTokenHash = sha256Hex(rawVerifyToken);
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

        await tx.q(
          `UPDATE email_verification_token SET expires_at = now() WHERE access_request_id = $1 AND used_at IS NULL`,
          [target.id]
        );
        await tx.q(
          `INSERT INTO email_verification_token (id, access_request_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4)`,
          [crypto.randomUUID(), target.id, verifyTokenHash, expiresAt]
        );

        issuedRawToken = rawVerifyToken;
        void sendAccessVerificationEmail({
          to: normalizedEmail,
          fullName: target.full_name,
          organisationName: target.organisation_name,
          verificationToken: rawVerifyToken,
          expiresAt
        });
      });

      await padTiming();

      if (issuedRawToken && cfg.appEnv === "test" && isDevTokenEnabled(cfg) && getHeader(req, "x-abate-test-echo-token") === "1") {
        res.setHeader("X-Abate-Dev-Verify-Token", issuedRawToken);
      }

      res.status(202).json({
        accepted: true,
        nextStep: "CHECK_EMAIL",
        message: "If a pending pilot access request exists for that work email, a new verification code has been sent.",
        requestId: res.locals.requestId || null
      });
    } catch (err) {
      await padTiming();
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 2c. POST /api/v2/public/inquiries & GET /api/v2/admin/inquiries
  // Public governance, contact, data-rights, security, support, and cohort consultation intake.
  // Insert-only via `abate_public_intake`; strictly prohibits raw employee personal data.
  // -------------------------------------------------------------
  app.post("/api/v2/public/inquiries", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const input = PublicInquiryBody.parse(req.body);

      if (input.website && input.website.trim().length > 0) {
        throw new AppError("VALIDATION", "Submission could not be accepted.");
      }

      // Match registration intake limits (10/15min per hashed IP, 3/15min per hashed email when supplied)
      const ip = (req.ip || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
      const ipHash = sha256Hex(`inquiry_ip:${cfg.pseudonymSecret}:${ip}`);
      const windowMs = intakeLimitOverride?.windowMs ?? 15 * 60 * 1000;
      const ipLimit = intakeLimitOverride?.ipPerWindow ?? (cfg.appEnv === "test" ? 30 : 10);
      const emailLimit = intakeLimitOverride?.emailPerWindow ?? (cfg.appEnv === "test" ? 10 : 3);
      const nowMs = Date.now();
      const ipCheck = consumeIntakeBucket(`inquiry:ip:${ipHash}`, ipLimit, windowMs, nowMs);
      if (!ipCheck.allowed) {
        res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
        res.status(429).json({
          code: "RATE_LIMITED",
          message: "Too many submissions from this network. Please wait and try again.",
          retryAfterSeconds: ipCheck.retryAfterSec,
          requestId: res.locals.requestId || null
        });
        return;
      }
      if (input.email) {
        const emailHash = sha256Hex(`inquiry_email:${cfg.pseudonymSecret}:${input.email.trim().toLowerCase()}`);
        const emailCheck = consumeIntakeBucket(`inquiry:email:${emailHash}`, emailLimit, windowMs, nowMs);
        if (!emailCheck.allowed) {
          res.setHeader("Retry-After", String(emailCheck.retryAfterSec));
          res.status(429).json({
            code: "RATE_LIMITED",
            message: "Too many submissions for this email address. Please wait and try again.",
            retryAfterSeconds: emailCheck.retryAfterSec,
            requestId: res.locals.requestId || null
          });
          return;
        }
      }

      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const retainUntil = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || null;

      try {
        await withPublicIntake(async (tx) => {
          await tx.q(
            `INSERT INTO public_inquiry (
               id, source_path, category, email, organization_name, notes,
               no_employee_data_confirmed, idempotency_key, retain_until
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              id,
              input.sourcePath,
              input.category,
              input.email ? input.email.toLowerCase() : null,
              input.organizationName ?? null,
              input.notes,
              true,
              idempotencyKey,
              retainUntil
            ]
          );
        });
      } catch (dbErr: any) {
        if (dbErr?.code !== "23505") throw dbErr;
      }

      res.status(202).json({
        id,
        status: "RECEIVED",
        sourcePath: input.sourcePath,
        category: input.category,
        createdAt,
        message: "Submission recorded safely without individual workforce data.",
        requestId: res.locals.requestId || null
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/admin/inquiries", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "status"]);
      await authenticateSuperAdminRequest(req);
      const limit = parseLimit(req, 100, 500);
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
      const allItems = await withPlatformAdmin(async (tx) => {
        const qRes = statusFilter
          ? await tx.q(`SELECT * FROM public_inquiry WHERE status = $1 ORDER BY created_at DESC, id DESC`, [statusFilter])
          : await tx.q(`SELECT * FROM public_inquiry ORDER BY created_at DESC, id DESC`);
        return qRes.rows.map((r: any) => ({
          id: r.id,
          sourcePath: r.source_path,
          category: r.category,
          maskedEmail: r.email ? maskSubjectIdentifier(r.email) : null,
          organizationName: r.organization_name,
          status: r.status,
          retainUntil: r.retain_until,
          createdAt: r.created_at
        }));
      });
      const page = applyCursorPagination(allItems, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (r: any) => String(r.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json({
        items: page.items,
        total: allItems.length,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/admin/inquiries/:id/status", async (req: Request, res: Response) => {
    try {
      const admin = await authenticateSuperAdminRequest(req);
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        throw new AppError("NOT_FOUND", "Inquiry not found.");
      }
      const body = UpdatePublicInquiryStatusBody.parse(req.body);
      const requestId = String(res.locals.requestId || "");

      const updated = await withPlatformAdmin(async (tx) => {
        const curRes = await tx.q(`SELECT * FROM public_inquiry WHERE id = $1`, [id]);
        if (!curRes.rowCount || curRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Inquiry not found.");
        }
        await tx.q(`UPDATE public_inquiry SET status = $1 WHERE id = $2`, [body.status, id]);
        await tx.q(
          `INSERT INTO platform_audit_event (id, operator, role, action, target_type, target_id, reason, details, request_id, step_up_verified)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            crypto.randomUUID(),
            admin.operator,
            admin.role,
            "public_inquiry.status.update",
            "public_inquiry",
            id,
            body.reason,
            JSON.stringify({ status: body.status, category: curRes.rows[0].category }),
            requestId || null,
            false
          ]
        );
        return {
          id,
          status: body.status,
          category: curRes.rows[0].category,
          reviewedBy: admin.operator,
          reason: body.reason
        };
      });

      res.status(200).json(updated);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 3. Super Admin Access-Request Review Queue
  // GET /api/v2/admin/access-requests, GET /:id, POST /:id/approve, /reject, /request-info
  // -------------------------------------------------------------
  app.get("/api/v2/admin/access-requests", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "status"]);
      await authenticateSuperAdminRequest(req);
      const limit = parseLimit(req, 100, 500);
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
      const allItems = await withPlatformAdmin(async (tx) => {
        const resQ = statusFilter
          ? await tx.q(`SELECT * FROM access_request WHERE status = $1 ORDER BY created_at DESC, id DESC`, [statusFilter])
          : await tx.q(`SELECT * FROM access_request ORDER BY created_at DESC, id DESC`);
        return resQ.rows.map((r: any) => ({
          id: r.id,
          fullName: r.full_name,
          maskedEmail: maskSubjectIdentifier(r.work_email),
          organisationName: r.organisation_name,
          jobTitle: r.job_title,
          sizeBand: r.size_band,
          sectorInterest: r.sector_interest,
          country: r.country,
          regionInterest: r.region_interest,
          message: r.message,
          status: r.status,
          emailVerifiedAt: r.email_verified_at ?? null,
          reviewedBy: r.reviewed_by ?? null,
          reviewReason: r.review_reason ?? null,
          reviewedAt: r.reviewed_at ?? null,
          provisionedTenantId: r.provisioned_tenant_id ?? null,
          retainUntil: r.retain_until,
          createdAt: r.created_at
        }));
      });
      const page = applyCursorPagination(allItems, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (r: any) => String(r.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json({ items: page.items, total: allItems.length, nextCursor: page.nextCursor, hasMore: page.hasMore });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/admin/access-requests/:id", async (req: Request, res: Response) => {
    try {
      await authenticateSuperAdminRequest(req);
      const reqId = String(req.params.id);
      if (!UUID_RE.test(reqId)) throw new AppError("NOT_FOUND", "Access request not found.");

      const item = await withPlatformAdmin(async (tx) => {
        const rRes = await tx.q(`SELECT * FROM access_request WHERE id = $1`, [reqId]);
        if (!rRes.rowCount || rRes.rowCount === 0) throw new AppError("NOT_FOUND", "Access request not found.");
        const r = rRes.rows[0];
        return {
          id: r.id,
          fullName: r.full_name,
          maskedEmail: maskSubjectIdentifier(r.work_email),
          organisationName: r.organisation_name,
          jobTitle: r.job_title,
          sizeBand: r.size_band,
          sectorInterest: r.sector_interest,
          country: r.country,
          regionInterest: r.region_interest,
          message: r.message,
          status: r.status,
          emailVerifiedAt: r.email_verified_at ?? null,
          reviewedBy: r.reviewed_by ?? null,
          reviewReason: r.review_reason ?? null,
          reviewedAt: r.reviewed_at ?? null,
          provisionedTenantId: r.provisioned_tenant_id ?? null,
          retainUntil: r.retain_until,
          createdAt: r.created_at
        };
      });
      res.status(200).json(item);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Approve & Atomically Provision Tenant + Root Org + Sector Pack + Onboarding Row + First EMPLOYER_ADMIN Invite
  app.post("/api/v2/admin/access-requests/:id/approve", async (req: Request, res: Response) => {
    try {
      const admin = await authenticateSuperAdminRequest(req);
      assertStepUpRecent(admin);
      const idempotencyKey = requireIdempotencyKey(req);
      const reqId = String(req.params.id);
      if (!UUID_RE.test(reqId)) throw new AppError("NOT_FOUND", "Access request not found.");

      const body = ApproveAccessRequestBody.parse(req.body);
      const requestId = String(res.locals.requestId || "");

      const outcome = await withPlatformAdmin(async (tx) => {
        const rRes = await tx.q(`SELECT * FROM access_request WHERE id = $1 FOR UPDATE`, [reqId]);
        if (!rRes.rowCount || rRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Access request not found.");
        }
        const ar = rRes.rows[0];

        // Idempotent retry: if already PROVISIONED, return the existing tenant without duplicating
        if (ar.status === "PROVISIONED" && ar.provisioned_tenant_id) {
          const invRes = await tx.q(
            `SELECT id, masked_email, domain_role, expires_at FROM platform_tenant_invite WHERE tenant_id = $1`,
            [ar.provisioned_tenant_id]
          );
          const inv = invRes.rows[0];
          return {
            replayed: true,
            accessRequestId: ar.id,
            status: "PROVISIONED",
            tenantId: ar.provisioned_tenant_id,
            bootstrapInvite: inv
              ? { id: inv.id, maskedEmail: inv.masked_email, domainRole: inv.domain_role, expiresAt: inv.expires_at }
              : null,
            workEmail: null as string | null,
            inviteToken: null as string | null,
            organisationName: ar.organisation_name
          };
        }

        if (ar.status !== "VERIFIED" && ar.status !== "INFO_REQUESTED") {
          throw new AppError(
            "CONFLICT",
            `Access request must be VERIFIED before approval (current status: ${ar.status}).`
          );
        }

        // Only launched/baseline packs may be enabled; "OTHER:*" stays on GENERIC baseline
        const desiredSector = body.sectorKey || (ar.sector_interest === "LEGAL" ? "LEGAL" : BASELINE_SECTOR_KEY);
        const pack = assertLaunchedOrBaselineSector(desiredSector);
        const targetRegion = body.region || ar.region_interest || "eu-west-2";

        const tenantId = crypto.randomUUID();
        const orgId = crypto.randomUUID();
        const inviteId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + body.inviteExpiresInHours * 3600 * 1000).toISOString();
        const emailHash = hashInviteEmail(ar.work_email);
        const maskedEmail = maskSubjectIdentifier(ar.work_email);
        const inviteToken = signInviteToken({
          inviteId,
          tenantId,
          kind: "platform",
          emailHash,
          domainRole: "EMPLOYER_ADMIN",
          expiresInSeconds: body.inviteExpiresInHours * 3600
        });
        const tokenHash = hashToken(inviteToken);

        // 1. Provision tenant in INVITED state
        await tx.q(
          `INSERT INTO tenant (id, name, region, jurisdiction_config_ref, state)
           VALUES ($1, $2, $3, $4, $5)`,
          [tenantId, ar.organisation_name, targetRegion, body.jurisdictionConfigRef ?? null, "INVITED"]
        );

        // 2. Provision root organization
        await tx.q(
          `INSERT INTO organization (id, tenant_id, parent_id, name)
           VALUES ($1, $2, $3, $4)`,
          [orgId, tenantId, null, `${ar.organisation_name} Root`]
        );

        // 3. Provision sector setting (GENERIC or launched pack only)
        await tx.q(
          `INSERT INTO tenant_sector_setting (tenant_id, sector_key, pack_key, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (tenant_id) DO UPDATE SET sector_key = EXCLUDED.sector_key, pack_key = EXCLUDED.pack_key, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [tenantId, pack.sector, pack.packKey, toNullableUuid(admin.operator)]
        );

        // 4. Initialize guided onboarding row (IN_PROGRESS; blocks ingestion until completed + terms accepted)
        await tx.q(
          `INSERT INTO tenant_onboarding (tenant_id, current_step, steps_completed, status, completed_by_principal_id, completed_at)
           VALUES ($1, $2, $3::jsonb, $4, $5, $6)
           ON CONFLICT (tenant_id) DO NOTHING`,
          [tenantId, 1, JSON.stringify({}), "IN_PROGRESS", null, null]
        );

        // Atomic-rollback test hook (strictly inactive unless armed by test-registration-onboarding.ts)
        if (failProvisioningHookForTest) {
          failProvisioningHookForTest();
        }

        // 5. Issue single-use hashed first EMPLOYER_ADMIN invitation (platform admin is NEVER added as a tenant member)
        await tx.q(
          `INSERT INTO platform_tenant_invite (
             id, tenant_id, organization_id, masked_email, email_hash, token_hash, invited_by, reason, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [inviteId, tenantId, orgId, maskedEmail, emailHash, tokenHash, admin.operator, body.reason, expiresAt]
        );

        // 6. Update access_request -> PROVISIONED
        await tx.q(
          `UPDATE access_request SET status = $1, reviewed_by = $2, review_reason = $3, provisioned_tenant_id = $4, reviewed_at = now(), updated_at = now() WHERE id = $5`,
          ["PROVISIONED", admin.operator, body.reason, tenantId, ar.id]
        );

        // 7. Record append-only platform audit (IDs and reason only; never raw form bodies)
        await tx.q(
          `INSERT INTO platform_audit_event (
             id, operator, role, action, target_type, target_id, reason, details, request_id, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            crypto.randomUUID(),
            admin.operator,
            admin.role,
            "access_request.approved_and_provisioned",
            "access_request",
            ar.id,
            body.reason,
            JSON.stringify({
              accessRequestId: ar.id,
              tenantId,
              rootOrganizationId: orgId,
              sectorKey: pack.sector,
              region: targetRegion,
              bootstrapInviteId: inviteId,
              idempotencyKeyHash: sha256Hex(idempotencyKey).slice(0, 16)
            }),
            requestId || null,
            true
          ]
        );

        return {
          replayed: false,
          accessRequestId: ar.id,
          status: "PROVISIONED",
          tenantId,
          rootOrganizationId: orgId,
          sectorKey: pack.sector,
          region: targetRegion,
          bootstrapInvite: {
            id: inviteId,
            maskedEmail,
            domainRole: "EMPLOYER_ADMIN" as const,
            expiresAt,
            inviteToken
          },
          workEmail: ar.work_email as string,
          inviteToken,
          organisationName: ar.organisation_name as string
        };
      });

      if (!outcome.replayed && outcome.workEmail && outcome.inviteToken && outcome.bootstrapInvite) {
        void sendInviteEmail({
          to: outcome.workEmail,
          inviteToken: outcome.inviteToken,
          expiresAt: outcome.bootstrapInvite.expiresAt,
          kind: "first-admin",
          tenantName: outcome.organisationName
        });
      }

      const cfg = loadConfig();
      const responseBootstrapInvite =
        outcome.bootstrapInvite && cfg.appEnv !== "test"
          ? {
              id: outcome.bootstrapInvite.id,
              maskedEmail: outcome.bootstrapInvite.maskedEmail,
              domainRole: outcome.bootstrapInvite.domainRole,
              expiresAt: outcome.bootstrapInvite.expiresAt
            }
          : outcome.bootstrapInvite;

      res.status(outcome.replayed ? 200 : 201).json({
        accessRequestId: outcome.accessRequestId,
        status: outcome.status,
        tenantId: outcome.tenantId,
        replayed: outcome.replayed,
        bootstrapInvite: responseBootstrapInvite
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/admin/access-requests/:id/reject", async (req: Request, res: Response) => {
    try {
      const admin = await authenticateSuperAdminRequest(req);
      assertStepUpRecent(admin);
      const reqId = String(req.params.id);
      if (!UUID_RE.test(reqId)) throw new AppError("NOT_FOUND", "Access request not found.");
      const body = ReviewAccessRequestBody.parse(req.body);
      const requestId = String(res.locals.requestId || "");

      const out = await withPlatformAdmin(async (tx) => {
        const rRes = await tx.q(`SELECT id, status FROM access_request WHERE id = $1 FOR UPDATE`, [reqId]);
        if (!rRes.rowCount || rRes.rowCount === 0) throw new AppError("NOT_FOUND", "Access request not found.");
        if (rRes.rows[0].status === "PROVISIONED") {
          throw new AppError("CONFLICT", "Cannot reject an access request that has already been provisioned.");
        }
        await tx.q(
          `UPDATE access_request SET status = $1, reviewed_by = $2, review_reason = $3, reviewed_at = now(), updated_at = now() WHERE id = $4`,
          ["REJECTED", admin.operator, body.reason, reqId]
        );
        await tx.q(
          `INSERT INTO platform_audit_event (
             id, operator, role, action, target_type, target_id, reason, details, request_id, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            crypto.randomUUID(),
            admin.operator,
            admin.role,
            "access_request.rejected",
            "access_request",
            reqId,
            body.reason,
            JSON.stringify({ accessRequestId: reqId, status: "REJECTED" }),
            requestId || null,
            true
          ]
        );
        return { id: reqId, status: "REJECTED", reviewedBy: admin.operator, reason: body.reason };
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/admin/access-requests/:id/request-info", async (req: Request, res: Response) => {
    try {
      const admin = await authenticateSuperAdminRequest(req);
      const reqId = String(req.params.id);
      if (!UUID_RE.test(reqId)) throw new AppError("NOT_FOUND", "Access request not found.");
      const body = ReviewAccessRequestBody.parse(req.body);
      const requestId = String(res.locals.requestId || "");

      const out = await withPlatformAdmin(async (tx) => {
        const rRes = await tx.q(`SELECT id, status FROM access_request WHERE id = $1 FOR UPDATE`, [reqId]);
        if (!rRes.rowCount || rRes.rowCount === 0) throw new AppError("NOT_FOUND", "Access request not found.");
        if (rRes.rows[0].status === "PROVISIONED" || rRes.rows[0].status === "REJECTED") {
          throw new AppError("CONFLICT", `Cannot request info for access request in status ${rRes.rows[0].status}.`);
        }
        await tx.q(
          `UPDATE access_request SET status = $1, reviewed_by = $2, review_reason = $3, reviewed_at = now(), updated_at = now() WHERE id = $4`,
          ["INFO_REQUESTED", admin.operator, body.reason, reqId]
        );
        await tx.q(
          `INSERT INTO platform_audit_event (
             id, operator, role, action, target_type, target_id, reason, details, request_id, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            crypto.randomUUID(),
            admin.operator,
            admin.role,
            "access_request.info_requested",
            "access_request",
            reqId,
            body.reason,
            JSON.stringify({ accessRequestId: reqId, status: "INFO_REQUESTED" }),
            requestId || null,
            Boolean(admin.stepUpAt)
          ]
        );
        return { id: reqId, status: "INFO_REQUESTED", reviewedBy: admin.operator, reason: body.reason };
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/admin/access-requests/prune", async (req: Request, res: Response) => {
    try {
      const admin = await authenticateSuperAdminRequest(req);
      assertStepUpRecent(admin);
      const body = ReviewAccessRequestBody.parse(req.body);
      const requestId = String(res.locals.requestId || "");
      const asOfIso = new Date().toISOString();

      const result = await withPlatformAdmin(async (tx) => {
        const delTokens = await tx.q(
          `DELETE FROM email_verification_token WHERE expires_at <= $1`,
          [asOfIso]
        );
        const delReqs = await tx.q(
          `DELETE FROM access_request WHERE status <> 'PROVISIONED' AND retain_until <= $1 RETURNING id`,
          [asOfIso]
        );
        const prunedRequests = delReqs.rowCount ?? (delReqs.rows?.length || 0);
        const prunedTokens = delTokens.rowCount ?? 0;

        await tx.q(
          `INSERT INTO platform_audit_event (
             id, operator, role, action, target_type, target_id, reason, details, request_id, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            crypto.randomUUID(),
            admin.operator,
            admin.role,
            "access_request.retention_pruned",
            "access_request",
            "retention-sweep",
            body.reason,
            JSON.stringify({ prunedRequests, prunedTokens, asOf: asOfIso }),
            requestId || null,
            true
          ]
        );

        return { prunedRequests, prunedTokens, asOf: asOfIso };
      });

      res.status(200).json(result);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 4. Versioned Legal Documents & Tenant Terms Acceptance
  // GET /api/v2/legal/documents
  // GET/POST /api/v2/tenant-admin/terms-acceptance
  // -------------------------------------------------------------
  app.get("/api/v2/legal/documents", async (_req: Request, res: Response) => {
    try {
      const docs = await withPlatformAdmin(async (tx) => {
        const r = await tx.q(`SELECT * FROM terms_version ORDER BY doc_type ASC, published_at DESC`);
        return r.rows.map((d: any) => ({
          id: d.id,
          docType: d.doc_type,
          version: d.version,
          title: d.title,
          summary: d.summary,
          contentSha256: d.content_sha256,
          status: d.status,
          effectiveFrom: d.effective_from,
          publishedAt: d.published_at
        }));
      });
      res.status(200).json({
        documents: docs,
        notice: "Documents marked PLACEHOLDER_DRAFT are structural placeholders awaiting Legal & DPO approval (G-07)."
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/tenant-admin/terms-acceptance", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.read", { tenantId: who.tenantId }, who.purpose);

      const items = await withTenant(who.tenantId, async (tx) => {
        const r = await tx.q(`SELECT * FROM terms_acceptance WHERE tenant_id = $1 ORDER BY accepted_at DESC`, [who.tenantId]);
        return r.rows.map((a: any) => ({
          id: a.id,
          termsVersionId: a.terms_version_id,
          docType: a.doc_type,
          version: a.version,
          acceptedByPrincipalId: a.accepted_by_principal_id,
          acceptedAt: a.accepted_at
        }));
      });
      res.status(200).json({ items });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/tenant-admin/terms-acceptance", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.manage", { tenantId: who.tenantId }, who.purpose);
      const idempotencyKey = requireIdempotencyKey(req);
      const body = TermsAcceptanceBody.parse(req.body);

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "tenant_admin.terms.accept",
        idempotencyKey,
        requestHash: computeRequestHash(body),
        actor,
        body: async (tx) => {
          const tvRes = await tx.q(`SELECT * FROM terms_version WHERE id = $1`, [body.termsVersionId]);
          if (!tvRes.rowCount || tvRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Legal document version not found.");
          }
          const tv = tvRes.rows[0];
          const accId = crypto.randomUUID();
          const ins = await tx.q(
            `INSERT INTO terms_acceptance (
               id, tenant_id, terms_version_id, doc_type, version, accepted_by_principal_id, accepted_by_subject
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (tenant_id, doc_type, version) DO UPDATE SET accepted_at = terms_acceptance.accepted_at
             RETURNING *`,
            [accId, who.tenantId, tv.id, tv.doc_type, tv.version, actor.principalId, who.subject]
          );
          const row = ins.rows[0] || {
            id: accId,
            terms_version_id: tv.id,
            doc_type: tv.doc_type,
            version: tv.version,
            accepted_by_principal_id: actor.principalId,
            accepted_at: new Date().toISOString()
          };
          const result = {
            id: row.id,
            termsVersionId: row.terms_version_id,
            docType: row.doc_type,
            version: row.version,
            acceptedByPrincipalId: row.accepted_by_principal_id,
            acceptedAt: row.accepted_at
          };
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "tenant_admin.terms.accept",
              resourceType: "terms_acceptance",
              resourceId: row.id,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`terms_version/${tv.id}`, `terms_doc/${tv.doc_type}@${tv.version}`]
            },
            events: [{
              aggregate: "terms_acceptance",
              aggregateId: row.id,
              aggregateVersion: 1,
              eventType: "tenant.terms.accepted",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`terms_version/${tv.id}`, `terms_doc/${tv.doc_type}@${tv.version}`]
            }]
          };
        }
      });

      res.status(201).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 5. Guided 8-Step Tenant Onboarding Wizard (Save, Resume & Complete)
  // GET /api/v2/tenant-admin/onboarding
  // PUT /api/v2/tenant-admin/onboarding
  // POST /api/v2/tenant-admin/onboarding/complete
  // -------------------------------------------------------------
  app.get("/api/v2/tenant-admin/onboarding", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.read", { tenantId: who.tenantId }, who.purpose);

      const out = await withTenant(who.tenantId, async (tx) => {
        const obRes = await tx.q(`SELECT * FROM tenant_onboarding WHERE tenant_id = $1`, [who.tenantId]);
        const ob = obRes.rows[0] || {
          tenant_id: who.tenantId,
          current_step: 1,
          steps_completed: {},
          status: "IN_PROGRESS",
          completed_by_principal_id: null,
          completed_at: null,
          updated_at: new Date().toISOString()
        };
        const taRes = await tx.q(`SELECT doc_type, version, accepted_at FROM terms_acceptance WHERE tenant_id = $1`, [who.tenantId]);
        const acceptedDocs = taRes.rows.map((r: any) => ({
          docType: r.doc_type,
          version: r.version,
          acceptedAt: r.accepted_at
        }));
        const acceptedSet = new Set(acceptedDocs.map((d: any) => d.docType));
        const missingTerms = REQUIRED_LEGAL_DOC_TYPES.filter((d) => !acceptedSet.has(d));
        const stepsObj = typeof ob.steps_completed === "string" ? JSON.parse(ob.steps_completed) : (ob.steps_completed || {});
        const missingSteps = ONBOARDING_REQUIRED_STEPS.filter((s) => !stepsObj[s]);

        return {
          tenantId: who.tenantId,
          currentStep: Number(ob.current_step || 1),
          stepsCompleted: stepsObj,
          requiredSteps: [...ONBOARDING_REQUIRED_STEPS],
          missingSteps,
          status: ob.status,
          completedByPrincipalId: ob.completed_by_principal_id ?? null,
          completedAt: ob.completed_at ?? null,
          updatedAt: ob.updated_at,
          termsAccepted: acceptedDocs,
          missingTerms,
          ingestionUnlocked: ob.status === "COMPLETED" && missingTerms.length === 0
        };
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.put("/api/v2/tenant-admin/onboarding", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.manage", { tenantId: who.tenantId }, who.purpose);
      const idempotencyKey = requireIdempotencyKey(req);
      const body = OnboardingSaveBody.parse(req.body);

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "tenant_admin.onboarding.save",
        idempotencyKey,
        requestHash: computeRequestHash(body),
        actor,
        body: async (tx) => {
          const existingRes = await tx.q(`SELECT * FROM tenant_onboarding WHERE tenant_id = $1`, [who.tenantId]);
          const existing = existingRes.rows[0];
          const prevSteps = existing
            ? (typeof existing.steps_completed === "string" ? JSON.parse(existing.steps_completed) : (existing.steps_completed || {}))
            : {};
          const mergedSteps: Record<string, boolean> = { ...prevSteps };
          for (const [k, v] of Object.entries(body.stepsCompleted)) {
            if ((ONBOARDING_REQUIRED_STEPS as readonly string[]).includes(k)) {
              mergedSteps[k] = Boolean(v);
            }
          }

          if (!existing) {
            await tx.q(
              `INSERT INTO tenant_onboarding (tenant_id, current_step, steps_completed, status, completed_by_principal_id, completed_at)
               VALUES ($1, $2, $3::jsonb, $4, $5, $6)`,
              [who.tenantId, body.currentStep, JSON.stringify(mergedSteps), "IN_PROGRESS", null, null]
            );
          } else {
            await tx.q(
              `UPDATE tenant_onboarding SET current_step = $1, steps_completed = $2::jsonb, updated_at = now() WHERE tenant_id = $3`,
              [body.currentStep, JSON.stringify(mergedSteps), who.tenantId]
            );
          }

          const result = {
            tenantId: who.tenantId,
            currentStep: body.currentStep,
            stepsCompleted: mergedSteps,
            status: existing?.status || "IN_PROGRESS"
          };
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "tenant_admin.onboarding.save",
              resourceType: "tenant_onboarding",
              resourceId: who.tenantId,
              resourceVersion: body.currentStep,
              result: "SUCCESS",
              evidenceRefs: [`tenant_onboarding/${who.tenantId}`, `step/${body.currentStep}`]
            },
            events: []
          };
        }
      });

      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/tenant-admin/onboarding/complete", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.manage", { tenantId: who.tenantId }, who.purpose);
      const idempotencyKey = requireIdempotencyKey(req);

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "tenant_admin.onboarding.complete",
        idempotencyKey,
        requestHash: computeRequestHash({ tenantId: who.tenantId, complete: true }),
        actor,
        body: async (tx) => {
          const obRes = await tx.q(`SELECT * FROM tenant_onboarding WHERE tenant_id = $1`, [who.tenantId]);
          const ob = obRes.rows[0];
          const stepsObj = ob
            ? (typeof ob.steps_completed === "string" ? JSON.parse(ob.steps_completed) : (ob.steps_completed || {}))
            : {};
          const missingSteps = ONBOARDING_REQUIRED_STEPS.filter((s) => !stepsObj[s]);
          if (missingSteps.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Cannot complete onboarding: missing required steps (${missingSteps.join(", ")}).`
            );
          }

          const taRes = await tx.q(`SELECT doc_type FROM terms_acceptance WHERE tenant_id = $1`, [who.tenantId]);
          const acceptedSet = new Set(taRes.rows.map((r: any) => String(r.doc_type)));
          const missingTerms = REQUIRED_LEGAL_DOC_TYPES.filter((d) => !acceptedSet.has(d));
          if (missingTerms.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Cannot complete onboarding: required legal documents must be accepted first (${missingTerms.join(", ")}).`
            );
          }

          await tx.q(
            `UPDATE tenant_onboarding SET status = 'COMPLETED', current_step = 8, completed_by_principal_id = $1, completed_at = now(), updated_at = now() WHERE tenant_id = $2`,
            [actor.principalId, who.tenantId]
          );

          const result = {
            tenantId: who.tenantId,
            status: "COMPLETED",
            ingestionUnlocked: true,
            completedByPrincipalId: actor.principalId,
            completedAt: new Date().toISOString()
          };
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "tenant_admin.onboarding.complete",
              resourceType: "tenant_onboarding",
              resourceId: who.tenantId,
              resourceVersion: 8,
              result: "SUCCESS",
              evidenceRefs: [`tenant_onboarding/${who.tenantId}`]
            },
            events: [{
              aggregate: "tenant_onboarding",
              aggregateId: who.tenantId,
              aggregateVersion: 8,
              eventType: "tenant.onboarding.completed",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`tenant_onboarding/${who.tenantId}`]
            }]
          };
        }
      });

      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 6. Account Active Sessions & Self-Revoke
  // GET /api/v2/account/sessions
  // POST /api/v2/account/sessions/:id/revoke
  // -------------------------------------------------------------
  app.get("/api/v2/account/sessions", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const sessions = await withTenant(who.tenantId, async (tx) => {
        const r = await tx.q(
          `SELECT id, role, auth_method, mfa_verified, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at, revoked_reason
           FROM auth_session WHERE tenant_id = $1 AND principal_id = $2 ORDER BY created_at DESC`,
          [who.tenantId, actor.principalId]
        );
        return r.rows.map((s: any) => ({
          id: s.id,
          role: s.role,
          authMethod: s.auth_method,
          mfaVerified: Boolean(s.mfa_verified),
          createdAt: s.created_at,
          lastSeenAt: s.last_seen_at,
          idleExpiresAt: s.idle_expires_at,
          absoluteExpiresAt: s.absolute_expires_at,
          revokedAt: s.revoked_at ?? null,
          revokedReason: s.revoked_reason ?? null,
          current: Boolean(who.sessionId && who.sessionId === s.id)
        }));
      });

      res.status(200).json({
        subject: who.subject,
        principalId: actor.principalId,
        tenantId: who.tenantId,
        sessions
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/account/sessions/:id/revoke", async (req: Request, res: Response) => {
    try {
      const authHeader = getHeader(req, "authorization");
      if (authHeader?.startsWith("CookieSession ")) {
        const cookieCsrf = readCookieFromHeader(req.headers.cookie, CSRF_COOKIE_NAME);
        const headerCsrf = getHeader(req, "x-csrf-token");
        if (!cookieCsrf || !headerCsrf || cookieCsrf !== headerCsrf) {
          throw new AppError("FORBIDDEN", "Invalid or missing CSRF token.");
        }
      }
      const who = await authenticate(authHeader);
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const sessionId = String(req.params.id);
      if (!UUID_RE.test(sessionId)) throw new AppError("NOT_FOUND", "Session not found.");

      const out = await withTenant(who.tenantId, async (tx) => {
        const sRes = await tx.q(
          `SELECT id, principal_id, revoked_at FROM auth_session WHERE id = $1 AND tenant_id = $2`,
          [sessionId, who.tenantId]
        );
        if (!sRes.rowCount || sRes.rowCount === 0 || sRes.rows[0].principal_id !== actor.principalId) {
          throw new AppError("NOT_FOUND", "Session not found.");
        }
        const nowIso = new Date().toISOString();
        await tx.q(
          `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE id = $3 AND revoked_at IS NULL`,
          [nowIso, "USER_REVOKED", sessionId]
        );
        return { id: sessionId, revoked: true, revokedAt: nowIso, clearedCurrentSession: Boolean(who.sessionId && who.sessionId === sessionId) };
      });
      if (out.clearedCurrentSession) {
        const cfg = loadConfig();
        res.setHeader("Set-Cookie", [formatClearSessionCookie(cfg), formatClearCsrfCookie(cfg)]);
      }
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // 7. Tenant Offboarding Request (Retention, Legal Holds & Tombstones)
  // GET /api/v2/tenant-admin/offboarding-requests
  // POST /api/v2/tenant-admin/offboarding-requests
  // -------------------------------------------------------------
  app.get("/api/v2/tenant-admin/offboarding-requests", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.read", { tenantId: who.tenantId }, who.purpose);

      const items = await withTenant(who.tenantId, async (tx) => {
        const r = await tx.q(`SELECT * FROM tenant_offboarding_request WHERE tenant_id = $1 ORDER BY created_at DESC`, [who.tenantId]);
        return r.rows.map((o: any) => ({
          id: o.id,
          reason: o.reason,
          activeLegalHoldsCount: Number(o.active_legal_holds_count || 0),
          retentionClassesSnapshot: o.retention_classes_snapshot || [],
          status: o.status,
          createdAt: o.created_at
        }));
      });
      res.status(200).json({ items });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/tenant-admin/offboarding-requests", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "tenant.onboarding.manage", { tenantId: who.tenantId }, who.purpose);
      const idempotencyKey = requireIdempotencyKey(req);
      const body = OffboardingRequestBody.parse(req.body);

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "tenant_admin.offboarding.request",
        idempotencyKey,
        requestHash: computeRequestHash(body),
        actor,
        body: async (tx) => {
          const holdsRes = await tx.q(
            `SELECT id, released_at FROM legal_hold WHERE tenant_id = $1`,
            [who.tenantId]
          );
          const activeHolds = holdsRes.rows.filter((h: any) => !h.released_at);
          const rcRes = await tx.q(
            `SELECT data_category, retention_days, status FROM retention_class WHERE tenant_id = $1`,
            [who.tenantId]
          );
          const retentionSnap = rcRes.rows.map((c: any) => ({
            dataClass: c.data_category || c.data_class || "WORK_FACT",
            minDays: Number(c.retention_days ?? c.min_days ?? 0),
            maxDays: Number(c.retention_days ?? c.max_days ?? 0)
          }));

          const id = crypto.randomUUID();
          const status = activeHolds.length > 0 ? "BLOCKED_BY_LEGAL_HOLD" : "REQUESTED";
          await tx.q(
            `INSERT INTO tenant_offboarding_request (
               id, tenant_id, requested_by_principal_id, requested_by_subject, reason,
               active_legal_holds_count, retention_classes_snapshot, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
            [id, who.tenantId, actor.principalId, who.subject, body.reason, activeHolds.length, JSON.stringify(retentionSnap), status]
          );

          const result = {
            id,
            status,
            activeLegalHoldsCount: activeHolds.length,
            retentionClassesSnapshot: retentionSnap,
            workflow: "RETENTION_LEGAL_HOLD_TOMBSTONE",
            message: activeHolds.length > 0
              ? `Offboarding request recorded but blocked by ${activeHolds.length} active legal hold(s). Release holds before purge/tombstone execution.`
              : "Offboarding request recorded. Platform Admin four-eyes approval and retention tombstone verification are required before tenant decommission."
          };

          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "tenant_admin.offboarding.request",
              resourceType: "tenant_offboarding_request",
              resourceId: id,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`offboarding_request/${id}`]
            },
            events: [{
              aggregate: "tenant_offboarding_request",
              aggregateId: id,
              aggregateVersion: 1,
              eventType: "tenant.offboarding.requested",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`offboarding_request/${id}`]
            }]
          };
        }
      });

      res.status(201).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });
}
