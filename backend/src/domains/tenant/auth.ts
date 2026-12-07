// backend/src/domains/tenant/auth.ts
import jwt from "jsonwebtoken";
import { isDevTokenEnabled, loadConfig } from "../../platform/config";
import { AppError } from "../../platform/errors";
import { withTenant } from "../../platform/db/with-tenant";
import { Actor } from "../../platform/command";
import {
  extractTenantClaimsFromOidc,
  hasOidcMfaClaim,
  OIDC_ASYMMETRIC_ALGS,
  verifyOidcJwt,
  verifySessionCookieToken
} from "../../platform/oidc";
import { validateAndTouchAuthSession } from "../../platform/session-store";

export interface AuthenticatedIdentity {
  tenantId: string;
  subject: string;
  purpose: string;
  role: string;
  sessionId?: string;
  mfaVerified?: boolean;
}

/**
 * createDevToken: Generates signed JWT for local/test development when dev token issuance is enabled.
 */
export function createDevToken(payload: {
  tenantId: string;
  subject: string;
  role?: string;
  purpose?: string;
}): string {
  const cfg = loadConfig();
  if (!isDevTokenEnabled(cfg)) {
    throw new AppError("NOT_FOUND", "Not found.");
  }
  return jwt.sign(
    {
      tenant_id: payload.tenantId,
      sub: payload.subject,
      role: payload.role || "RISK_OWNER",
      purpose: payload.purpose || "WORKPLACE_RISK_ASSESSMENT"
    },
    cfg.authSecret,
    {
      issuer: cfg.authIssuer,
      audience: cfg.authAudience,
      expiresIn: "8h"
    }
  );
}

/**
 * authenticate: Binds tenant to verified identity via OIDC asymmetric JWT, OIDC HttpOnly cookie session,
 * or (local/test only) HS256 dev token.
 */
export async function authenticate(authHeader: string | null | undefined): Promise<AuthenticatedIdentity> {
  if (!authHeader) {
    throw new AppError("UNAUTHENTICATED", "Authentication required: missing or invalid Bearer token.");
  }

  const cfg = loadConfig();
  if (authHeader.startsWith("CookieSession ")) {
    const session = verifySessionCookieToken(authHeader.slice("CookieSession ".length), cfg);
    if (session.sessionId) {
      await validateAndTouchAuthSession(session.tenantId, session.sessionId, new Date(), cfg);
    }
    return {
      tenantId: session.tenantId,
      subject: session.subject,
      purpose: "WORKPLACE_RISK_ASSESSMENT",
      role: session.role,
      sessionId: session.sessionId,
      mfaVerified: session.mfaVerified
    };
  }

  if (!authHeader.startsWith("Bearer ")) {
    throw new AppError("UNAUTHENTICATED", "Authentication required: missing or invalid Bearer token.");
  }

  const token = authHeader.slice(7);
  const decodedHeader = jwt.decode(token, { complete: true })?.header;
  const alg = typeof decodedHeader?.alg === "string" ? decodedHeader.alg : "";

  if (OIDC_ASYMMETRIC_ALGS.includes(alg as jwt.Algorithm)) {
    const claims = await verifyOidcJwt(token, { cfg });
    const identity = extractTenantClaimsFromOidc(claims, cfg);
    return {
      tenantId: identity.tenantId,
      subject: identity.subject,
      purpose: (typeof claims.purpose === "string" && claims.purpose) || "WORKPLACE_RISK_ASSESSMENT",
      role: identity.role,
      mfaVerified: hasOidcMfaClaim(claims)
    };
  }

  if (!isDevTokenEnabled(cfg)) {
    throw new AppError("UNAUTHENTICATED", "OIDC Bearer token or verified session cookie required.");
  }

  try {
    const decoded = jwt.verify(token, cfg.authSecret, {
      algorithms: ["HS256"],
      issuer: cfg.authIssuer,
      audience: cfg.authAudience
    }) as any;

    const tenantId = decoded.tenant_id as string;
    const subject = decoded.sub as string;
    const purpose = (decoded.purpose as string) || "WORKPLACE_RISK_ASSESSMENT";
    // Fail closed: a token without a role claim used to be treated as RISK_OWNER (the most privileged control role)
    const role = decoded.role as string;

    if (!tenantId || !subject || !role) {
      throw new AppError("UNAUTHENTICATED", "Token payload missing mandatory claims (tenant_id, sub, role).");
    }

    return { tenantId, subject, purpose, role };
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    throw new AppError("UNAUTHENTICATED", "Invalid or expired token.");
  }
}

/**
 * resolveActor: Resolves effective roles and memberships at a point in time.
 */
export async function resolveActor(
  tenantId: string,
  subject: string,
  at: Date = new Date(),
  claimedRole?: string
): Promise<Actor> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.q(
      `SELECT p.id, p.active, t.state AS tenant_state, m.organization_id, m.domain_role
       FROM principal p
       JOIN tenant t ON t.id = p.tenant_id
       JOIN effective_membership m ON m.principal_id = p.id AND m.tenant_id = p.tenant_id
       WHERE p.external_subject = $1
         AND m.valid_from <= $2
         AND (m.valid_to IS NULL OR m.valid_to > $2)`,
      [subject, at.toISOString()]
    );

    if (r.rowCount === 0) {
      throw new AppError("FORBIDDEN", "Subject has no active effective membership for this tenant.");
    }

    if (r.rows[0].tenant_state === "SUSPENDED") {
      throw new AppError("FORBIDDEN", "Tenant is suspended; logins and ingestion are paused while records are preserved.");
    }

    if (r.rows[0].active === false) {
      throw new AppError("FORBIDDEN", "Principal account has been deactivated.");
    }

    const principalId = r.rows[0].id;
    const memberships = r.rows.map(row => ({
      organization_id: row.organization_id,
      domain_role: row.domain_role
    }));

    // The token's role is a *selection* among roles the principal actually holds. Dev tokens (local/test) may pick any
    // role so the role switcher and demos work; elsewhere a role that is not backed by an effective membership is rejected.
    const cfg = loadConfig();
    if (claimedRole && cfg.appEnv !== "local" && cfg.appEnv !== "test") {
      if (!memberships.some(m => m.domain_role === claimedRole)) {
        throw new AppError("FORBIDDEN", "Token role is not granted by an effective membership.");
      }
    }

    return {
      principalId,
      tenantId,
      memberships
    };
  });
}

export interface PermissionRule {
  allowedRoles: readonly string[];
  deniedPurposes?: readonly string[];
}

export const PROHIBITED_PURPOSES: readonly string[] = [
  "INDIVIDUAL_SCORING",
  "INDIVIDUAL_EVALUATION",
  "PERFORMANCE_RANKING",
  "EMPLOYEE_SURVEILLANCE",
  "DISCIPLINARY_ACTION"
];

const CORE_GOVERNANCE_ROLES = ["RISK_OWNER", "CONTROL_OWNER", "REVIEWER", "EMPLOYER_ADMIN"] as const;
const READ_ROLES = [
  "RISK_OWNER",
  "CONTROL_OWNER",
  "APPROVER",
  "REVIEWER",
  "EMPLOYER_ADMIN",
  "IMPLEMENTATION_OWNER",
  "DPO",
  "PRIVACY_OFFICER",
  "VIEWER",
  "WORKER_REP"
] as const;
const ADMIN_ROLES = ["RISK_OWNER", "EMPLOYER_ADMIN"] as const;
const RETENTION_ROLES = ["RISK_OWNER", "EMPLOYER_ADMIN", "DPO", "PRIVACY_OFFICER"] as const;
const INGEST_ROLES = ["RISK_OWNER", "CONTROL_OWNER", "REVIEWER", "EMPLOYER_ADMIN", "INGESTION_OPERATOR"] as const;
const ACTION_ROLES = ["RISK_OWNER", "CONTROL_OWNER"] as const;
// Separation rule (ADR-007): Tenant Admin (EMPLOYER_ADMIN) NEVER receives control/hazard approval authority from the admin role alone.
export const APPROVAL_ROLES = ["RISK_OWNER", "APPROVER"] as const;
const TENANT_ADMIN_ONLY_ROLES = ["EMPLOYER_ADMIN"] as const;
const TENANT_ADMIN_READ_ROLES = ["EMPLOYER_ADMIN", "RISK_OWNER", "DPO", "PRIVACY_OFFICER"] as const;
const AUDIT_READ_ROLES = ["EMPLOYER_ADMIN", "RISK_OWNER", "REVIEWER", "DPO", "PRIVACY_OFFICER"] as const;

/**
 * Single RBAC permission registry (BE-004 / CR-01 / Completion Plan §6).
 * Every domain command maps explicitly to allowed roles and prohibited purposes;
 * unknown commands fail closed.
 */
export const PERMISSION_REGISTRY: Record<string, PermissionRule> = {
  "organization.create": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "org.create": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "tenant.organization.manage": { allowedRoles: ADMIN_ROLES },
  "tenant.sector_profile.set": { allowedRoles: ADMIN_ROLES },
  "tenant.users.read": { allowedRoles: TENANT_ADMIN_READ_ROLES },
  "tenant.users.manage": { allowedRoles: TENANT_ADMIN_ONLY_ROLES },
  "tenant.invitations.manage": { allowedRoles: TENANT_ADMIN_ONLY_ROLES },
  "tenant.memberships.manage": { allowedRoles: TENANT_ADMIN_ONLY_ROLES },
  "tenant.audit.read": { allowedRoles: AUDIT_READ_ROLES },
  "tenant.usage.read": { allowedRoles: TENANT_ADMIN_READ_ROLES },
  "connection.read": { allowedRoles: READ_ROLES },
  "connection.admin": { allowedRoles: INGEST_ROLES },
  "receipt.read": { allowedRoles: READ_ROLES },
  "work_fact.read": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "ingest.batch": { allowedRoles: INGEST_ROLES },
  "correction.record": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "correction.acknowledge": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "jurisdiction.read": { allowedRoles: READ_ROLES },
  "entitlements.read": { allowedRoles: READ_ROLES },
  "policy.read": { allowedRoles: READ_ROLES },
  "evidence_package.read": { allowedRoles: READ_ROLES },
  "retention.read": { allowedRoles: READ_ROLES },
  "retention.class.set": { allowedRoles: RETENTION_ROLES },
  "retention.run": { allowedRoles: RETENTION_ROLES },
  "legal_hold.place": { allowedRoles: RETENTION_ROLES },
  "legal_hold.release": { allowedRoles: RETENTION_ROLES },
  "rights_request.erase": { allowedRoles: RETENTION_ROLES },
  "ai.run.read": { allowedRoles: READ_ROLES },
  "ai.kill_switch.read": { allowedRoles: READ_ROLES },
  "action.propose": { allowedRoles: ACTION_ROLES },
  "action.dispatch": { allowedRoles: ACTION_ROLES },
  "control.approve": { allowedRoles: APPROVAL_ROLES },
  "control.create": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "control.implement": { allowedRoles: ["RISK_OWNER", "CONTROL_OWNER", "IMPLEMENTATION_OWNER", "EMPLOYER_ADMIN"] },
  "control.verify": { allowedRoles: ["RISK_OWNER", "REVIEWER", "APPROVER", "EMPLOYER_ADMIN"] },
  "hazard.create": { allowedRoles: CORE_GOVERNANCE_ROLES },
  "hazard.disposition": { allowedRoles: APPROVAL_ROLES },
  "support.diagnostic.generate": { allowedRoles: CORE_GOVERNANCE_ROLES }
};

export function getPermissionRule(command: string): PermissionRule | null {
  return PERMISSION_REGISTRY[command] ?? null;
}

export function canActorPerform(
  actor: Actor,
  command: string,
  purpose?: string
): boolean {
  const rule = getPermissionRule(command);
  if (!rule) return false;
  if (purpose) {
    const upperPurpose = purpose.toUpperCase();
    if (
      PROHIBITED_PURPOSES.includes(upperPurpose) ||
      (rule.deniedPurposes && rule.deniedPurposes.includes(upperPurpose))
    ) {
      return false;
    }
  }
  return actor.memberships.some((m) => rule.allowedRoles.includes(m.domain_role));
}

export function computeAllowedActions(
  actor: Actor,
  claimedRole?: string,
  purpose?: string
): string[] {
  const effectiveRoles = new Set<string>(actor.memberships.map((m) => String(m.domain_role)));
  const cfg = loadConfig();
  // In local/test dev switcher, honor selected claimedRole as active view while never widening beyond claimedRole when pure EMPLOYER_ADMIN
  if (claimedRole && (cfg.appEnv === "local" || cfg.appEnv === "test")) {
    effectiveRoles.clear();
    effectiveRoles.add(claimedRole);
  }
  const actions: string[] = [];
  for (const [cmd, rule] of Object.entries(PERMISSION_REGISTRY)) {
    if (purpose) {
      const upper = purpose.toUpperCase();
      if (PROHIBITED_PURPOSES.includes(upper) || rule.deniedPurposes?.includes(upper)) {
        continue;
      }
    }
    if (rule.allowedRoles.some((r) => effectiveRoles.has(r))) {
      actions.push(cmd);
    }
  }
  return actions.sort();
}

/**
 * authorize: Pure authorization function checking tenant scope, single permission registry,
 * command-to-role mapping, and prohibited purpose guards. Fails closed on unknown commands.
 */
export function authorize(
  actor: Actor,
  command: string,
  resource?: { tenantId?: string; organizationId?: string },
  purpose?: string
): void {
  // Tenant scope check: actor cannot act on a resource belonging to a different tenant
  if (resource?.tenantId && resource.tenantId !== actor.tenantId) {
    throw new AppError("NOT_FOUND", "Not found."); // Never reveal foreign existence
  }

  if (purpose) {
    const upperPurpose = purpose.toUpperCase();
    if (PROHIBITED_PURPOSES.includes(upperPurpose)) {
      throw new AppError("FORBIDDEN", `Prohibited purpose '${purpose}' is refused by constitutional boundary.`);
    }
  }

  const rule = getPermissionRule(command);
  if (!rule) {
    throw new AppError("FORBIDDEN", `Command '${command}' is not registered in the authorization policy.`);
  }

  if (purpose && rule.deniedPurposes?.includes(purpose.toUpperCase())) {
    throw new AppError("FORBIDDEN", `Purpose '${purpose}' is not permitted for command '${command}'.`);
  }

  const hasValidRole = actor.memberships.some((m) => rule.allowedRoles.includes(m.domain_role));
  if (!hasValidRole) {
    throw new AppError("FORBIDDEN", `Insufficient role privileges to execute '${command}'.`);
  }
}


/**
 * Separation of duties: the person who owns a control must not also approve it.
 * Enforced outside local/test; the seeded demo has a single risk owner who walks the whole workflow.
 */
export function requireSeparationOfDuties(
  ownerPrincipalId: string | null | undefined,
  actorPrincipalId: string,
  appEnv: string = loadConfig().appEnv
): void {
  if (appEnv === "local" || appEnv === "test") return;
  if (ownerPrincipalId && ownerPrincipalId === actorPrincipalId) {
    throw new AppError("FORBIDDEN", "Separation of duties: the control owner cannot approve their own control.");
  }
}
