// backend/src/domains/notifications/index.ts
// Tenant-scoped in-app notifications with strict payload-leakage guards:
// Notifications carry IDs and deep-link paths only — never personal data,
// employee names, pseudonyms, or counts below the privacy floor.

import crypto from "node:crypto";
import { AppError } from "../../platform/errors";
import { withTenant, checkPgHealth } from "../../platform/db/with-tenant";

export const NOTIFICATION_EVENT_TYPES = [
  "APPROVAL_REQUESTED",
  "CONTROL_OVERDUE",
  "CONNECTOR_STALE",
  "JOB_FAILED"
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];
export type NotificationSeverity = "INFO" | "WARNING" | "CRITICAL";

export interface NotificationRecord {
  id: string;
  tenantId: string;
  recipientPrincipalId: string;
  eventType: NotificationEventType;
  severity: NotificationSeverity;
  title: string;
  body: string;
  resourceType: string | null;
  resourceId: string | null;
  actionPath: string | null;
  dedupeKey: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferenceRecord {
  eventType: NotificationEventType;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  updatedAt: string | null;
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "email address", re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i },
  { label: "pseudonym token", re: /\bpsn_[a-z0-9_-]{4,}\b/i },
  { label: "subject_ref field", re: /\bsubject_ref\b/i },
  { label: "below-floor cohort count", re: /\b(?:n\s*=\s*[0-9]|contributors?\s*[:=]\s*[0-9]|count\s*[:=]\s*[0-9])\b/i },
  { label: "raw payload snippet", re: /"work_fact"|"identity_map"|"message_body"/i }
];

/**
 * Enforces the constitutional rule that notifications carry IDs and links only —
 * zero personal data, zero pseudonyms, zero raw payloads, and zero below-floor counts.
 */
export function assertSafeNotificationContent(title: string, body: string): void {
  const combined = `${title}\n${body}`;
  if (title.length > 160 || body.length > 500) {
    throw new AppError("VALIDATION", "Notification title/body exceeds safe operational length.");
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(combined)) {
      throw new AppError(
        "VALIDATION",
        `Notification content rejected by privacy guard (${rule.label} is prohibited).`
      );
    }
  }
}

// In-memory store used only when PostgreSQL is offline (MEMORY_ONLY dev/unit mode)
const memNotifications = new Map<string, NotificationRecord>();
const memPreferences = new Map<string, NotificationPreferenceRecord>();

function prefKey(tenantId: string, principalId: string, eventType: NotificationEventType): string {
  return `${tenantId}:${principalId}:${eventType}`;
}

export function resetMemoryNotifications(): void {
  memNotifications.clear();
  memPreferences.clear();
}

export async function getNotificationPreferences(
  tenantId: string,
  principalId: string
): Promise<NotificationPreferenceRecord[]> {
  if (!(await checkPgHealth())) {
    return NOTIFICATION_EVENT_TYPES.map((eventType) => {
      const existing = memPreferences.get(prefKey(tenantId, principalId, eventType));
      return existing ?? { eventType, inAppEnabled: true, emailEnabled: false, updatedAt: null };
    });
  }

  return await withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `SELECT event_type, in_app_enabled, email_enabled, updated_at
       FROM notification_preference
       WHERE tenant_id = $1 AND principal_id = $2`,
      [tenantId, principalId]
    );
    const byType = new Map<string, any>();
    for (const r of res.rows) byType.set(String(r.event_type), r);

    return NOTIFICATION_EVENT_TYPES.map((eventType) => {
      const r = byType.get(eventType);
      return {
        eventType,
        inAppEnabled: r ? Boolean(r.in_app_enabled) : true,
        emailEnabled: r ? Boolean(r.email_enabled) : false,
        updatedAt: r?.updated_at ?? null
      };
    });
  });
}

export async function updateNotificationPreferences(
  tenantId: string,
  principalId: string,
  updates: Array<{ eventType: NotificationEventType; inAppEnabled: boolean; emailEnabled?: boolean }>
): Promise<NotificationPreferenceRecord[]> {
  const nowIso = new Date().toISOString();

  if (!(await checkPgHealth())) {
    for (const u of updates) {
      memPreferences.set(prefKey(tenantId, principalId, u.eventType), {
        eventType: u.eventType,
        inAppEnabled: u.inAppEnabled,
        emailEnabled: Boolean(u.emailEnabled),
        updatedAt: nowIso
      });
    }
    return getNotificationPreferences(tenantId, principalId);
  }

  await withTenant(tenantId, async (tx) => {
    for (const u of updates) {
      await tx.q(
        `INSERT INTO notification_preference (tenant_id, principal_id, event_type, in_app_enabled, email_enabled, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (tenant_id, principal_id, event_type)
         DO UPDATE SET in_app_enabled = EXCLUDED.in_app_enabled,
                       email_enabled = EXCLUDED.email_enabled,
                       updated_at = now()`,
        [tenantId, principalId, u.eventType, u.inAppEnabled, Boolean(u.emailEnabled)]
      );
    }
  });

  return getNotificationPreferences(tenantId, principalId);
}

export async function createNotification(input: {
  tenantId: string;
  recipientPrincipalId: string;
  eventType: NotificationEventType;
  severity?: NotificationSeverity;
  title: string;
  body: string;
  resourceType?: string | null;
  resourceId?: string | null;
  actionPath?: string | null;
  dedupeKey?: string | null;
}): Promise<NotificationRecord | null> {
  assertSafeNotificationContent(input.title, input.body);

  // Respect per-principal in-app preference
  const prefs = await getNotificationPreferences(input.tenantId, input.recipientPrincipalId);
  const pref = prefs.find((p) => p.eventType === input.eventType);
  if (pref && !pref.inAppEnabled) {
    return null;
  }

  const severity: NotificationSeverity = input.severity ?? "INFO";
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (!(await checkPgHealth())) {
    if (input.dedupeKey) {
      for (const existing of memNotifications.values()) {
        if (
          existing.tenantId === input.tenantId &&
          existing.recipientPrincipalId === input.recipientPrincipalId &&
          existing.dedupeKey === input.dedupeKey
        ) {
          return existing;
        }
      }
    }
    const rec: NotificationRecord = {
      id,
      tenantId: input.tenantId,
      recipientPrincipalId: input.recipientPrincipalId,
      eventType: input.eventType,
      severity,
      title: input.title,
      body: input.body,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      actionPath: input.actionPath ?? null,
      dedupeKey: input.dedupeKey ?? null,
      readAt: null,
      createdAt
    };
    memNotifications.set(id, rec);
    return rec;
  }

  return await withTenant(input.tenantId, async (tx) => {
    const res = await tx.q(
      `INSERT INTO notification (
         id, tenant_id, recipient_principal_id, event_type, severity,
         title, body, resource_type, resource_id, action_path, dedupe_key
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (tenant_id, recipient_principal_id, dedupe_key) WHERE dedupe_key IS NOT NULL
       DO NOTHING
       RETURNING *`,
      [
        id,
        input.tenantId,
        input.recipientPrincipalId,
        input.eventType,
        severity,
        input.title,
        input.body,
        input.resourceType ?? null,
        input.resourceId ?? null,
        input.actionPath ?? null,
        input.dedupeKey ?? null
      ]
    );
    if (!res.rowCount || res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      recipientPrincipalId: r.recipient_principal_id,
      eventType: r.event_type,
      severity: r.severity,
      title: r.title,
      body: r.body,
      resourceType: r.resource_type ?? null,
      resourceId: r.resource_id ?? null,
      actionPath: r.action_path ?? null,
      dedupeKey: r.dedupe_key ?? null,
      readAt: r.read_at ?? null,
      createdAt: r.created_at
    };
  });
}

export async function listNotifications(
  tenantId: string,
  principalId: string,
  opts: { unreadOnly?: boolean } = {}
): Promise<{ items: NotificationRecord[]; unreadCount: number }> {
  if (!(await checkPgHealth())) {
    const all = Array.from(memNotifications.values())
      .filter((n) => n.tenantId === tenantId && n.recipientPrincipalId === principalId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const unreadCount = all.filter((n) => !n.readAt).length;
    const items = opts.unreadOnly ? all.filter((n) => !n.readAt) : all;
    return { items, unreadCount };
  }

  return await withTenant(tenantId, async (tx) => {
    const countRes = await tx.q(
      `SELECT count(*)::int AS cnt FROM notification
       WHERE tenant_id = $1 AND recipient_principal_id = $2 AND read_at IS NULL`,
      [tenantId, principalId]
    );
    const listRes = await tx.q(
      opts.unreadOnly
        ? `SELECT * FROM notification
           WHERE tenant_id = $1 AND recipient_principal_id = $2 AND read_at IS NULL
           ORDER BY created_at DESC, id DESC LIMIT 200`
        : `SELECT * FROM notification
           WHERE tenant_id = $1 AND recipient_principal_id = $2
           ORDER BY created_at DESC, id DESC LIMIT 200`,
      [tenantId, principalId]
    );
    return {
      unreadCount: Number(countRes.rows[0]?.cnt || 0),
      items: listRes.rows.map((r: any) => ({
        id: r.id,
        tenantId: r.tenant_id,
        recipientPrincipalId: r.recipient_principal_id,
        eventType: r.event_type,
        severity: r.severity,
        title: r.title,
        body: r.body,
        resourceType: r.resource_type ?? null,
        resourceId: r.resource_id ?? null,
        actionPath: r.action_path ?? null,
        dedupeKey: r.dedupe_key ?? null,
        readAt: r.read_at ?? null,
        createdAt: r.created_at
      }))
    };
  });
}

export async function markNotificationRead(
  tenantId: string,
  principalId: string,
  notificationId: string
): Promise<{ id: string; readAt: string }> {
  const nowIso = new Date().toISOString();
  if (!(await checkPgHealth())) {
    const rec = memNotifications.get(notificationId);
    if (!rec || rec.tenantId !== tenantId || rec.recipientPrincipalId !== principalId) {
      throw new AppError("NOT_FOUND", "Notification not found.");
    }
    rec.readAt = rec.readAt || nowIso;
    return { id: rec.id, readAt: rec.readAt };
  }

  return await withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `UPDATE notification
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND tenant_id = $2 AND recipient_principal_id = $3
       RETURNING id, read_at`,
      [notificationId, tenantId, principalId]
    );
    if (!res.rowCount || res.rowCount === 0) {
      throw new AppError("NOT_FOUND", "Notification not found.");
    }
    return { id: res.rows[0].id, readAt: res.rows[0].read_at };
  });
}

export async function markAllNotificationsRead(
  tenantId: string,
  principalId: string
): Promise<{ updated: number }> {
  const nowIso = new Date().toISOString();
  if (!(await checkPgHealth())) {
    let updated = 0;
    for (const rec of memNotifications.values()) {
      if (rec.tenantId === tenantId && rec.recipientPrincipalId === principalId && !rec.readAt) {
        rec.readAt = nowIso;
        updated++;
      }
    }
    return { updated };
  }

  return await withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `UPDATE notification
       SET read_at = now()
       WHERE tenant_id = $1 AND recipient_principal_id = $2 AND read_at IS NULL`,
      [tenantId, principalId]
    );
    return { updated: res.rowCount || 0 };
  });
}

/** Notifications are best-effort, but a failure must be visible. Logs the error code only, never content or recipients. */
function logNotificationFailure(eventType: NotificationEventType, stage: string, err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code;
  console.error(`[Notifications] ${eventType} ${stage} failed: ${typeof code === "string" ? code : "unknown"}`);
}

/**
 * Resolves active principal IDs holding any of the target roles in a tenant
 * (under FORCE RLS via withTenant) and dispatches privacy-safe notifications.
 * Best-effort: never throws to abort the primary domain mutation.
 */
export async function notifyTenantRoles(input: {
  tenantId: string;
  roles: string[];
  fallbackPrincipalIds?: string[];
  eventType: NotificationEventType;
  severity?: NotificationSeverity;
  title: string;
  body: string;
  resourceType?: string | null;
  resourceId?: string | null;
  actionPath?: string | null;
  dedupeKey?: string | null;
}): Promise<number> {
  try {
    assertSafeNotificationContent(input.title, input.body);
    const recipients = new Set<string>(input.fallbackPrincipalIds ?? []);
    const roleSet = new Set(input.roles.map((r) => r.toUpperCase()));
    const nowMs = Date.now();

    try {
      const memberIds = await withTenant(input.tenantId, async (tx) => {
        const res = await tx.q(
          "SELECT principal_id, domain_role, valid_from, valid_to FROM effective_membership WHERE tenant_id = $1",
          [input.tenantId]
        );
        const ids: string[] = [];
        for (const r of res.rows) {
          if (!roleSet.has(String(r.domain_role || "").toUpperCase())) continue;
          const vf = r.valid_from ? Date.parse(String(r.valid_from)) : NaN;
          const vt = r.valid_to ? Date.parse(String(r.valid_to)) : NaN;
          if (!Number.isNaN(vf) && vf > nowMs) continue;
          if (!Number.isNaN(vt) && vt <= nowMs) continue;
          if (r.principal_id) ids.push(String(r.principal_id));
        }
        return ids;
      });
      for (const id of memberIds) recipients.add(id);
    } catch (err) {
      // Fall back to fallbackPrincipalIds if membership query is unavailable in minimal unit fixtures
      logNotificationFailure(input.eventType, "recipient lookup", err);
    }

    let createdCount = 0;
    for (const principalId of recipients) {
      // One bad recipient must not stop delivery to the others
      try {
        const created = await createNotification({
          tenantId: input.tenantId,
          recipientPrincipalId: principalId,
          eventType: input.eventType,
          severity: input.severity,
          title: input.title,
          body: input.body,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          actionPath: input.actionPath,
          dedupeKey: input.dedupeKey
        });
        if (created) createdCount++;
      } catch (err) {
        logNotificationFailure(input.eventType, "delivery", err);
      }
    }
    return createdCount;
  } catch (err) {
    logNotificationFailure(input.eventType, "delivery", err);
    return 0;
  }
}

export async function emitControlApprovalRequested(args: {
  tenantId: string;
  controlId: string;
  version: number;
  fallbackPrincipalId?: string;
}): Promise<number> {
  const shortId = args.controlId.slice(0, 8);
  return notifyTenantRoles({
    tenantId: args.tenantId,
    roles: ["APPROVER", "RISK_OWNER"],
    fallbackPrincipalIds: args.fallbackPrincipalId ? [args.fallbackPrincipalId] : [],
    eventType: "APPROVAL_REQUESTED",
    severity: "WARNING",
    title: "Control approval requested",
    body: `Control ${shortId} (v${args.version}) requires human approval before implementation.`,
    resourceType: "intervention",
    resourceId: args.controlId,
    actionPath: "/app/risk-assurance",
    dedupeKey: `approval-requested:${args.controlId}:v${args.version}`
  });
}

export async function emitControlOverdueNotification(args: {
  tenantId: string;
  ownerPrincipalId: string;
  controlId: string;
  dueDate: string;
}): Promise<NotificationRecord | null> {
  const shortId = args.controlId.slice(0, 8);
  const dayKey = new Date().toISOString().slice(0, 10);
  try {
    return await createNotification({
      tenantId: args.tenantId,
      recipientPrincipalId: args.ownerPrincipalId,
      eventType: "CONTROL_OVERDUE",
      severity: "WARNING",
      title: "Control past due date",
      body: `Control ${shortId} passed due date ${args.dueDate.slice(0, 10)} and remains open.`,
      resourceType: "intervention",
      resourceId: args.controlId,
      actionPath: "/app/risk-assurance",
      dedupeKey: `control-overdue:${args.controlId}:${dayKey}`
    });
  } catch (err) {
    logNotificationFailure("CONTROL_OVERDUE", "delivery", err);
    return null;
  }
}

export async function emitStaleConnectorNotification(args: {
  tenantId: string;
  connectionId: string;
  source: string;
  fallbackPrincipalId?: string;
}): Promise<number> {
  const shortId = args.connectionId.slice(0, 8);
  const safeSource = args.source.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "connector";
  const dayKey = new Date().toISOString().slice(0, 10);
  return notifyTenantRoles({
    tenantId: args.tenantId,
    roles: ["EMPLOYER_ADMIN", "RISK_OWNER"],
    fallbackPrincipalIds: args.fallbackPrincipalId ? [args.fallbackPrincipalId] : [],
    eventType: "CONNECTOR_STALE",
    severity: "WARNING",
    title: "Source connector is stale",
    body: `Connection ${shortId} (${safeSource}) missed its expected sync cadence. Review ingestion health.`,
    resourceType: "source_connection",
    resourceId: args.connectionId,
    actionPath: "/app/ingestion",
    dedupeKey: `connector-stale:${args.connectionId}:${dayKey}`
  });
}

export async function emitJobFailedNotification(args: {
  tenantId: string;
  recipientPrincipalId: string;
  jobId: string;
  jobType: string;
  errorCode: string;
}): Promise<NotificationRecord | null> {
  const shortId = args.jobId.slice(0, 8);
  const safeType = args.jobType.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 48) || "async_job";
  const safeErr = args.errorCode.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 48) || "JOB_FAILED";
  try {
    return await createNotification({
      tenantId: args.tenantId,
      recipientPrincipalId: args.recipientPrincipalId,
      eventType: "JOB_FAILED",
      severity: "CRITICAL",
      title: "Background job failed",
      body: `Job ${shortId} (${safeType}) failed with code ${safeErr}.`,
      resourceType: "async_job",
      resourceId: args.jobId,
      actionPath: "/app/operations",
      dedupeKey: `job-failed:${args.jobId}`
    });
  } catch (err) {
    logNotificationFailure("JOB_FAILED", "delivery", err);
    return null;
  }
}

/**
 * Phase 4: Approval expiry and re-approval reminder producer.
 * Carries resource IDs, version, date, and in-app link ONLY (zero PII, zero contributor counts).
 */
export async function emitControlApprovalReminder(args: {
  tenantId: string;
  controlId: string;
  version: number;
  reviewDate: string;
  reason: "APPROVAL_EXPIRING" | "REAPPROVAL_REQUIRED";
  fallbackPrincipalId?: string;
}): Promise<number> {
  const shortId = args.controlId.slice(0, 8);
  const safeDate = args.reviewDate.slice(0, 10);
  const title =
    args.reason === "REAPPROVAL_REQUIRED"
      ? "Control re-approval required"
      : "Control approval approaching review date";
  const body =
    args.reason === "REAPPROVAL_REQUIRED"
      ? `Control ${shortId} (v${args.version}) was modified after approval and requires re-approval.`
      : `Control ${shortId} (v${args.version}) approval review is due on ${safeDate}.`;
  return notifyTenantRoles({
    tenantId: args.tenantId,
    roles: ["APPROVER", "RISK_OWNER"],
    fallbackPrincipalIds: args.fallbackPrincipalId ? [args.fallbackPrincipalId] : [],
    eventType: "APPROVAL_REQUESTED",
    severity: "WARNING",
    title,
    body,
    resourceType: "control",
    resourceId: args.controlId,
    actionPath: `/app/risk-assurance?control=${encodeURIComponent(args.controlId)}`,
    dedupeKey: `approval-reminder:${args.controlId}:v${args.version}:${args.reason}:${safeDate}`
  });
}
