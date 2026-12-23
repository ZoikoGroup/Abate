// backend/src/platform/session-store.ts
// Server-side session lifecycle, single-use signed invite tokens, offboarding revocation,
// and allow-listed RP-initiated OIDC logout helpers.
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { AppConfig, loadConfig } from "./config";
import { AppError } from "./errors";
import { withTenant, withPlatformAdmin, type Tx } from "./db/with-tenant";
import { assertSafeOutboundUrl } from "./ssrf";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function deriveInviteSigningKey(cfg: AppConfig): Buffer {
  return crypto.createHmac("sha256", cfg.authSecret).update("abate-invite-v1").digest();
}

export function hashInviteEmail(email: string, cfg: AppConfig = loadConfig()): string {
  return crypto
    .createHmac("sha256", cfg.pseudonymSecret)
    .update(`invite:${email.trim().toLowerCase()}`)
    .digest("hex");
}

export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export interface SignedInviteClaims {
  inviteId: string;
  tenantId: string;
  kind: "platform" | "tenant";
  emailHash: string;
  domainRole: string;
  exp: number;
}

export function signInviteToken(
  payload: {
    inviteId: string;
    tenantId: string;
    kind: "platform" | "tenant";
    emailHash: string;
    domainRole: string;
    expiresInSeconds: number;
  },
  cfg: AppConfig = loadConfig()
): string {
  const ttl = Math.max(60, Math.min(payload.expiresInSeconds, 30 * 24 * 3600));
  return jwt.sign(
    {
      inv_id: payload.inviteId,
      tenant_id: payload.tenantId,
      inv_kind: payload.kind,
      email_hash: payload.emailHash,
      domain_role: payload.domainRole,
      typ: "abate_invite"
    },
    deriveInviteSigningKey(cfg),
    {
      algorithm: "HS256",
      issuer: cfg.authIssuer,
      audience: `${cfg.authAudience}:invite`,
      expiresIn: ttl
    }
  );
}

export function verifyInviteToken(token: string, cfg: AppConfig = loadConfig()): SignedInviteClaims {
  let decoded: any;
  try {
    decoded = jwt.verify(token, deriveInviteSigningKey(cfg), {
      algorithms: ["HS256"],
      issuer: cfg.authIssuer,
      audience: `${cfg.authAudience}:invite`
    });
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      throw new AppError("CONFLICT", "Invitation link has expired. Ask an administrator to send a new invitation.");
    }
    throw new AppError("FORBIDDEN", "Invitation link is invalid or malformed.");
  }

  if (
    !decoded ||
    decoded.typ !== "abate_invite" ||
    !UUID_RE.test(String(decoded.inv_id || "")) ||
    !UUID_RE.test(String(decoded.tenant_id || "")) ||
    (decoded.inv_kind !== "platform" && decoded.inv_kind !== "tenant") ||
    typeof decoded.email_hash !== "string" ||
    typeof decoded.domain_role !== "string"
  ) {
    throw new AppError("FORBIDDEN", "Invitation token claims are invalid.");
  }

  return {
    inviteId: decoded.inv_id,
    tenantId: decoded.tenant_id,
    kind: decoded.inv_kind,
    emailHash: decoded.email_hash,
    domainRole: decoded.domain_role,
    exp: Number(decoded.exp || 0)
  };
}

// ---------------------------------------------------------------------------
// Server-side Tenant Session Lifecycle (auth_session)
// ---------------------------------------------------------------------------

export interface AuthSessionRecord {
  id: string;
  tenantId: string;
  principalId: string;
  subject: string;
  role: string;
  authMethod: "oidc" | "dev";
  mfaVerified: boolean;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
}

export async function createAuthSession(
  tx: Tx,
  args: {
    sessionId?: string;
    tenantId: string;
    principalId: string;
    subject: string;
    role: string;
    authMethod: "oidc" | "dev";
    mfaVerified: boolean;
    refreshToken?: string | null;
    /** Cap inherited from the session this one replaces, so rotation never restarts the absolute lifetime */
    notAfter?: string | null;
    now?: Date;
    cfg?: AppConfig;
  }
): Promise<AuthSessionRecord> {
  const cfg = args.cfg ?? loadConfig();
  const now = args.now ?? new Date();
  const sessionId = args.sessionId || crypto.randomUUID();
  const freshAbsoluteMs = now.getTime() + cfg.sessionAbsoluteTimeoutSeconds * 1000;
  const absoluteMs = args.notAfter ? Math.min(freshAbsoluteMs, Date.parse(args.notAfter)) : freshAbsoluteMs;
  const idleExpiresAt = new Date(Math.min(now.getTime() + cfg.sessionIdleTimeoutSeconds * 1000, absoluteMs)).toISOString();
  const absoluteExpiresAt = new Date(absoluteMs).toISOString();
  const refreshHash = args.refreshToken ? hashToken(args.refreshToken) : null;

  await tx.q(
    `INSERT INTO auth_session (
       id, tenant_id, principal_id, subject, role, auth_method, mfa_verified,
       refresh_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11)`,
    [
      sessionId,
      args.tenantId,
      args.principalId,
      args.subject,
      args.role,
      args.authMethod,
      args.mfaVerified,
      refreshHash,
      now.toISOString(),
      idleExpiresAt,
      absoluteExpiresAt
    ]
  );

  return {
    id: sessionId,
    tenantId: args.tenantId,
    principalId: args.principalId,
    subject: args.subject,
    role: args.role,
    authMethod: args.authMethod,
    mfaVerified: args.mfaVerified,
    idleExpiresAt,
    absoluteExpiresAt
  };
}

export async function validateAndTouchAuthSession(
  tenantId: string,
  sessionId: string,
  now: Date = new Date(),
  cfg: AppConfig = loadConfig()
): Promise<{ idleExpiresAt: string; absoluteExpiresAt: string }> {
  if (!UUID_RE.test(sessionId)) {
    throw new AppError("UNAUTHENTICATED", "Invalid session identifier.");
  }

  const outcome = await withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `SELECT id, revoked_at, idle_expires_at, absolute_expires_at FROM auth_session WHERE id = $1`,
      [sessionId]
    );
    if (!res.rowCount || res.rowCount === 0) {
      return { ok: false as const, message: "Session not found or expired." };
    }
    const row = res.rows[0];
    if (row.revoked_at) {
      return { ok: false as const, message: "Session has been revoked." };
    }
    const nowMs = now.getTime();
    const absMs = new Date(row.absolute_expires_at).getTime();
    if (absMs <= nowMs) {
      await tx.q(
        `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE id = $3`,
        [now.toISOString(), "ABSOLUTE_TIMEOUT", sessionId]
      );
      return { ok: false as const, message: "Session absolute lifetime exceeded. Please sign in again." };
    }
    if (new Date(row.idle_expires_at).getTime() <= nowMs) {
      await tx.q(
        `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE id = $3`,
        [now.toISOString(), "IDLE_TIMEOUT", sessionId]
      );
      return { ok: false as const, message: "Session expired due to inactivity. Please sign in again." };
    }

    const nextIdle = new Date(
      Math.min(
        nowMs + cfg.sessionIdleTimeoutSeconds * 1000,
        absMs
      )
    ).toISOString();
    await tx.q(
      `UPDATE auth_session SET last_seen_at = $1, idle_expires_at = $2 WHERE id = $3`,
      [now.toISOString(), nextIdle, sessionId]
    );
    return { ok: true as const, idleExpiresAt: nextIdle, absoluteExpiresAt: new Date(absMs).toISOString() };
  });

  if (!outcome.ok) {
    throw new AppError("UNAUTHENTICATED", outcome.message);
  }
  return { idleExpiresAt: outcome.idleExpiresAt, absoluteExpiresAt: outcome.absoluteExpiresAt };
}

export async function revokeAuthSession(
  tenantId: string,
  sessionId: string,
  reason = "USER_LOGOUT"
): Promise<number> {
  if (!UUID_RE.test(sessionId)) return 0;
  return withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE id = $3 AND revoked_at IS NULL`,
      [new Date().toISOString(), reason, sessionId]
    );
    return res.rowCount ?? 0;
  });
}

export async function revokeAllPrincipalSessionsTx(
  tx: Tx,
  tenantId: string,
  principalId: string,
  reason: string
): Promise<number> {
  const res = await tx.q(
    `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE tenant_id = $3 AND principal_id = $4 AND revoked_at IS NULL`,
    [new Date().toISOString(), reason, tenantId, principalId]
  );
  return res.rowCount ?? 0;
}

export async function revokeAllSubjectSessions(
  tenantId: string,
  subject: string,
  reason = "LOGOUT_ALL"
): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2, refresh_token_hash = NULL WHERE tenant_id = $3 AND subject = $4 AND revoked_at IS NULL`,
      [new Date().toISOString(), reason, tenantId, subject]
    );
    return res.rowCount ?? 0;
  });
}

export async function revokeAllTenantSessionsTx(
  tx: Tx,
  tenantId: string,
  reason: string
): Promise<number> {
  const res = await tx.q(
    `UPDATE auth_session SET revoked_at = $1, revoked_reason = $2 WHERE tenant_id = $3 AND revoked_at IS NULL`,
    [new Date().toISOString(), reason, tenantId]
  );
  return res.rowCount ?? 0;
}

// ---------------------------------------------------------------------------
// Server-side Platform Admin Session Revocation (admin_session)
// ---------------------------------------------------------------------------

const revokedAdminSessionsMemory = new Set<string>();

export async function registerAdminSession(args: {
  sessionId: string;
  operator: string;
  authMethod: string;
  expiresAt: string;
}): Promise<void> {
  revokedAdminSessionsMemory.delete(args.sessionId);
  await withPlatformAdmin(async (tx) => {
    await tx.q(
      `INSERT INTO admin_session (id, operator, auth_method, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [args.sessionId, args.operator, args.authMethod, args.expiresAt]
    );
  });
}

export async function revokeAdminSession(sessionId: string, reason = "ADMIN_LOGOUT"): Promise<void> {
  if (!UUID_RE.test(sessionId)) return;
  revokedAdminSessionsMemory.add(sessionId);
  await withPlatformAdmin(async (tx) => {
    await tx.q(
      `UPDATE admin_session SET revoked_at = $1, revoked_reason = $2 WHERE id = $3 AND revoked_at IS NULL`,
      [new Date().toISOString(), reason, sessionId]
    );
  });
}

export async function isAdminSessionRevoked(sessionId: string | null | undefined): Promise<boolean> {
  if (!sessionId || !UUID_RE.test(sessionId)) return false;
  if (revokedAdminSessionsMemory.has(sessionId)) return true;
  const revoked = await withPlatformAdmin(async (tx) => {
    const res = await tx.q(`SELECT revoked_at FROM admin_session WHERE id = $1`, [sessionId]);
    if (!res.rowCount || res.rowCount === 0) return false;
    return Boolean(res.rows[0].revoked_at);
  });
  if (revoked) revokedAdminSessionsMemory.add(sessionId);
  return revoked;
}

// ---------------------------------------------------------------------------
// Allow-listed Logout Redirect & RP-Initiated OIDC End-Session
// ---------------------------------------------------------------------------

export function resolveSafeLogoutRedirect(
  requestedUri: string | null | undefined,
  cfg: AppConfig = loadConfig()
): string {
  const defaultOrigin = new URL(cfg.clientUrl).origin;
  const fallback = `${defaultOrigin}/login`;
  if (!requestedUri || !requestedUri.trim()) {
    return fallback;
  }

  const trimmed = requestedUri.trim();
  // Reject protocol-relative or non-http(s) URLs immediately
  if (trimmed.startsWith("//") || /^(javascript|data|vbscript):/i.test(trimmed)) {
    throw new AppError("VALIDATION", "Logout redirect URL is not allow-listed.");
  }

  let parsed: URL;
  try {
    parsed = trimmed.startsWith("/") ? new URL(trimmed, defaultOrigin) : new URL(trimmed);
  } catch {
    throw new AppError("VALIDATION", "Logout redirect URL is malformed.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError("VALIDATION", "Logout redirect URL must use http or https.");
  }

  const allowedOrigins = new Set<string>([defaultOrigin]);
  for (const entry of cfg.postLogoutRedirectAllowlist) {
    try {
      allowedOrigins.add(new URL(entry).origin);
    } catch {
      // ignore malformed env entries
    }
  }

  if (!allowedOrigins.has(parsed.origin)) {
    throw new AppError("VALIDATION", "Logout redirect URL is not on the allow-list.");
  }

  return parsed.toString();
}

export function buildRpInitiatedLogoutUrl(
  postLogoutRedirectUri: string,
  cfg: AppConfig = loadConfig()
): string | null {
  if (!cfg.oidcEndSessionEndpoint) return null;
  assertSafeOutboundUrl(cfg.oidcEndSessionEndpoint, {
    cfg,
    allowLocalInDev: true,
    label: "OIDC end-session endpoint"
  });
  const url = new URL(cfg.oidcEndSessionEndpoint);
  if (cfg.oidcClientId) {
    url.searchParams.set("client_id", cfg.oidcClientId);
  }
  url.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri);
  return url.toString();
}
