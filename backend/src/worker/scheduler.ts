// backend/src/worker/scheduler.ts
// Lease-locked scheduled job runner for abate_worker.
// Guarantees overlap protection across concurrent worker replicas and records
// only safe operational summaries + errorCode/requestId (never raw payloads or stack traces).

import crypto from "node:crypto";
import { withWorker, withOps, checkPgHealth } from "../platform/db/with-tenant";
import { memDb } from "../platform/db/mem-db";
import { deriveConnectionHealth } from "../domains/ingest/freshness";
import { setStaleConnectorCount } from "../platform/monitoring";
import { runScheduledRetentionPass } from "./retention-executor";
import { prunePublishedOutbox } from "./outbox-publisher";
import { pruneExpiredRateLimitBuckets } from "../platform/rate-limit";

export type ScheduledJobKey =
  | "retention_sweep"
  | "outbox_prune"
  | "connector_freshness_check"
  | "rate_limit_prune"
  | "token_and_session_cleanup";

export interface ScheduledJobView {
  jobKey: string;
  description: string;
  intervalSeconds: number;
  enabled: boolean;
  state: "IDLE" | "RUNNING" | "FAILED";
  lockedBy: string | null;
  leaseExpiresAt: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: "SUCCESS" | "FAILED" | null;
  lastDurationMs: number | null;
  lastSummary: Record<string, number | string | boolean>;
  errorCode: string | null;
  requestId: string | null;
}

export interface ScheduledJobTickResult {
  executed: Array<{
    jobKey: string;
    status: "SUCCESS" | "FAILED";
    durationMs: number;
    requestId: string;
    errorCode: string | null;
    summary: Record<string, number | string | boolean>;
  }>;
}

const DEFAULT_LEASE_SECONDS = 300;

// In-memory fallback registry used only when Postgres is not active (MEMORY_ONLY dev/unit mode)
const memJobs = new Map<string, ScheduledJobView>([
  [
    "retention_sweep",
    {
      jobKey: "retention_sweep",
      description: "Execute due tenant retention policies while respecting legal holds",
      intervalSeconds: 3600,
      enabled: true,
      state: "IDLE",
      lockedBy: null,
      leaseExpiresAt: null,
      lastRunAt: null,
      nextRunAt: new Date().toISOString(),
      lastStatus: null,
      lastDurationMs: null,
      lastSummary: {},
      errorCode: null,
      requestId: null
    }
  ],
  [
    "outbox_prune",
    {
      jobKey: "outbox_prune",
      description: "Prune published outbox_event rows older than configured retention window",
      intervalSeconds: 21600,
      enabled: true,
      state: "IDLE",
      lockedBy: null,
      leaseExpiresAt: null,
      lastRunAt: null,
      nextRunAt: new Date().toISOString(),
      lastStatus: null,
      lastDurationMs: null,
      lastSummary: {},
      errorCode: null,
      requestId: null
    }
  ],
  [
    "connector_freshness_check",
    {
      jobKey: "connector_freshness_check",
      description: "Evaluate connector freshness from ops_connector_health and update stale gauge",
      intervalSeconds: 300,
      enabled: true,
      state: "IDLE",
      lockedBy: null,
      leaseExpiresAt: null,
      lastRunAt: null,
      nextRunAt: new Date().toISOString(),
      lastStatus: null,
      lastDurationMs: null,
      lastSummary: {},
      errorCode: null,
      requestId: null
    }
  ],
  [
    "rate_limit_prune",
    {
      jobKey: "rate_limit_prune",
      description: "Delete expired rate_limit_bucket rows to bound table growth",
      intervalSeconds: 3600,
      enabled: true,
      state: "IDLE",
      lockedBy: null,
      leaseExpiresAt: null,
      lastRunAt: null,
      nextRunAt: new Date().toISOString(),
      lastStatus: null,
      lastDurationMs: null,
      lastSummary: {},
      errorCode: null,
      requestId: null
    }
  ],
  [
    "token_and_session_cleanup",
    {
      jobKey: "token_and_session_cleanup",
      description: "Prune expired/revoked auth sessions and expired single-use verification tokens",
      intervalSeconds: 3600,
      enabled: true,
      state: "IDLE",
      lockedBy: null,
      leaseExpiresAt: null,
      lastRunAt: null,
      nextRunAt: new Date().toISOString(),
      lastStatus: null,
      lastDurationMs: null,
      lastSummary: {},
      errorCode: null,
      requestId: null
    }
  ]
]);

export async function runConnectorFreshnessCheck(): Promise<{ checked: number; stale: number; delayed: number; fresh: number }> {
  const rows = await withOps(async (tx) => {
    const res = await tx.q("SELECT id, state, last_success_at, expected_cadence_seconds FROM ops_connector_health");
    return res.rows;
  });

  let stale = 0;
  let delayed = 0;
  let fresh = 0;
  const now = new Date();
  for (const r of rows) {
    if (r.state && r.state !== "ACTIVE") continue;
    const health = deriveConnectionHealth(
      {
        lastSuccessAt: r.last_success_at ?? null,
        expectedCadenceSeconds: Number(r.expected_cadence_seconds || 3600)
      },
      now
    );
    if (health === "STALE") stale++;
    else if (health === "DELAYED") delayed++;
    else if (health === "FRESH") fresh++;
  }
  setStaleConnectorCount(stale);
  return { checked: rows.length, stale, delayed, fresh };
}

export async function runTokenAndSessionCleanup(
  now: Date = new Date()
): Promise<{ prunedSessions: number; prunedVerificationTokens: number; prunedWebhookReplays: number }> {
  const cutoff24hMs = now.getTime() - 24 * 3600 * 1000;
  const cutoff7dMs = now.getTime() - 7 * 24 * 3600 * 1000;

  if (!(await checkPgHealth())) {
    let prunedSessions = 0;
    for (const [id, s] of memDb.authSessions.entries()) {
      const absMs = s.absolute_expires_at ? Date.parse(String(s.absolute_expires_at)) : NaN;
      const idleMs = s.idle_expires_at ? Date.parse(String(s.idle_expires_at)) : NaN;
      const revMs = s.revoked_at ? Date.parse(String(s.revoked_at)) : NaN;
      if (
        (!Number.isNaN(absMs) && absMs < cutoff24hMs) ||
        (!Number.isNaN(idleMs) && idleMs < cutoff24hMs) ||
        (!Number.isNaN(revMs) && revMs < cutoff7dMs)
      ) {
        memDb.authSessions.delete(id);
        prunedSessions++;
      }
    }
    let prunedVerificationTokens = 0;
    for (const [id, tok] of memDb.emailVerificationTokens.entries()) {
      const expMs = tok.expires_at ? Date.parse(String(tok.expires_at)) : NaN;
      const usedMs = tok.used_at ? Date.parse(String(tok.used_at)) : NaN;
      if (
        (!Number.isNaN(expMs) && expMs < cutoff24hMs) ||
        (!Number.isNaN(usedMs) && usedMs < cutoff7dMs)
      ) {
        memDb.emailVerificationTokens.delete(id);
        prunedVerificationTokens++;
      }
    }
    return { prunedSessions, prunedVerificationTokens, prunedWebhookReplays: 0 };
  }

  return await withWorker(async (tx) => {
    const sessRes = await tx.q(
      `DELETE FROM auth_session
       WHERE absolute_expires_at < now() - interval '24 hours'
          OR idle_expires_at < now() - interval '24 hours'
          OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')`
    );
    const tokRes = await tx.q(
      `DELETE FROM email_verification_token
       WHERE expires_at < now() - interval '24 hours'
          OR (used_at IS NOT NULL AND used_at < now() - interval '7 days')`
    );
    const replayRes = await tx.q(
      `DELETE FROM email_webhook_replay
       WHERE expires_at <= now()`
    );
    return {
      prunedSessions: Number(sessRes.rowCount || 0),
      prunedVerificationTokens: Number(tokRes.rowCount || 0),
      prunedWebhookReplays: Number(replayRes.rowCount || 0)
    };
  });
}

async function executeScheduledJobHandler(
  jobKey: ScheduledJobKey,
  opts: { outboxPruneOlderThanHours?: number }
): Promise<Record<string, number | string | boolean>> {
  switch (jobKey) {
    case "retention_sweep": {
      const res = await runScheduledRetentionPass();
      // The other tenants have been swept; the run still counts as failed so it is alerted and retried
      if (res.failedTenants.length > 0) {
        throw new Error(`Retention sweep failed for ${res.failedTenants.length} tenant(s).`);
      }
      return { tenantsEvaluated: res.tenantsEvaluated, runsExecuted: res.runsExecuted, totalPurged: res.totalPurged };
    }
    case "outbox_prune": {
      const res = await prunePublishedOutbox(opts.outboxPruneOlderThanHours ?? 168);
      return { pruned: res.prunedCount };
    }
    case "connector_freshness_check": {
      return await runConnectorFreshnessCheck();
    }
    case "rate_limit_prune": {
      return await pruneExpiredRateLimitBuckets();
    }
    case "token_and_session_cleanup": {
      return await runTokenAndSessionCleanup();
    }
  }
}

/**
 * Atomically claims a due scheduled job in PostgreSQL (or memory fallback) using a timed lease.
 * Returns null if another worker already holds an active lease or the job is not yet due.
 */
export async function claimScheduledJobLease(
  jobKey: ScheduledJobKey,
  workerId: string,
  leaseSeconds = DEFAULT_LEASE_SECONDS
): Promise<{ jobKey: ScheduledJobKey; intervalSeconds: number; requestId: string; runId: string } | null> {
  const requestId = `job-${crypto.randomUUID().slice(0, 12)}`;

  if (!(await checkPgHealth())) {
    const job = memJobs.get(jobKey);
    if (!job || !job.enabled) return null;
    const nowMs = Date.now();
    const leaseExpMs = job.leaseExpiresAt ? Date.parse(job.leaseExpiresAt) : 0;
    const nextRunMs = job.nextRunAt ? Date.parse(job.nextRunAt) : 0;
    if (leaseExpMs > nowMs || nextRunMs > nowMs) return null;
    job.state = "RUNNING";
    job.lockedBy = workerId;
    job.leaseExpiresAt = new Date(nowMs + leaseSeconds * 1000).toISOString();
    return { jobKey, intervalSeconds: job.intervalSeconds, requestId, runId: crypto.randomUUID() };
  }

  return await withWorker(async (tx) => {
    const claimed = await tx.q(
      `UPDATE scheduled_job
       SET state = 'RUNNING',
           locked_by = $2,
           lease_expires_at = now() + ($3 * interval '1 second'),
           updated_at = now()
       WHERE job_key = $1
         AND enabled = true
         AND next_run_at <= now()
         AND (lease_expires_at IS NULL OR lease_expires_at <= now())
       RETURNING job_key, interval_seconds`,
      [jobKey, workerId, leaseSeconds]
    );
    if (!claimed.rowCount || claimed.rowCount === 0) return null;
    const row = claimed.rows[0];
    const runId = crypto.randomUUID();
    await tx.q(
      `INSERT INTO scheduled_job_run (id, job_key, worker_id, request_id, status, started_at)
       VALUES ($1, $2, $3, $4, 'RUNNING', now())`,
      [runId, jobKey, workerId, requestId]
    );
    return {
      jobKey,
      intervalSeconds: Number(row.interval_seconds || 300),
      requestId,
      runId
    };
  });
}

export async function completeScheduledJobLease(
  claim: { jobKey: ScheduledJobKey; intervalSeconds: number; requestId: string; runId: string },
  outcome:
    | { ok: true; durationMs: number; summary: Record<string, number | string | boolean> }
    | { ok: false; durationMs: number; errorCode: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const nextRunIso = new Date(Date.now() + claim.intervalSeconds * 1000).toISOString();

  if (!(await checkPgHealth())) {
    const job = memJobs.get(claim.jobKey);
    if (!job) return;
    job.lockedBy = null;
    job.leaseExpiresAt = null;
    job.lastRunAt = nowIso;
    job.nextRunAt = nextRunIso;
    job.lastDurationMs = outcome.durationMs;
    if (outcome.ok) {
      job.state = "IDLE";
      job.lastStatus = "SUCCESS";
      job.lastSummary = outcome.summary;
      job.errorCode = null;
      job.requestId = claim.requestId;
    } else {
      job.state = "FAILED";
      job.lastStatus = "FAILED";
      job.errorCode = outcome.errorCode;
      job.requestId = claim.requestId;
    }
    return;
  }

  await withWorker(async (tx) => {
    if (outcome.ok) {
      await tx.q(
        `UPDATE scheduled_job
         SET state = 'IDLE',
             locked_by = NULL,
             lease_expires_at = NULL,
             last_run_at = now(),
             next_run_at = now() + ($2 * interval '1 second'),
             last_status = 'SUCCESS',
             last_duration_ms = $3,
             last_summary = $4::jsonb,
             last_error_code = NULL,
             last_request_id = $5,
             updated_at = now()
         WHERE job_key = $1`,
        [claim.jobKey, claim.intervalSeconds, outcome.durationMs, JSON.stringify(outcome.summary), claim.requestId]
      );
      await tx.q(
        `UPDATE scheduled_job_run
         SET status = 'SUCCESS', finished_at = now(), duration_ms = $2, summary = $3::jsonb
         WHERE id = $1`,
        [claim.runId, outcome.durationMs, JSON.stringify(outcome.summary)]
      );
    } else {
      await tx.q(
        `UPDATE scheduled_job
         SET state = 'FAILED',
             locked_by = NULL,
             lease_expires_at = NULL,
             last_run_at = now(),
             next_run_at = now() + ($2 * interval '1 second'),
             last_status = 'FAILED',
             last_duration_ms = $3,
             last_error_code = $4,
             last_request_id = $5,
             updated_at = now()
         WHERE job_key = $1`,
        [claim.jobKey, claim.intervalSeconds, outcome.durationMs, outcome.errorCode, claim.requestId]
      );
      await tx.q(
        `UPDATE scheduled_job_run
         SET status = 'FAILED', finished_at = now(), duration_ms = $2, error_code = $3
         WHERE id = $1`,
        [claim.runId, outcome.durationMs, outcome.errorCode]
      );
    }
  });
}

/**
 * Runs all due enabled scheduled jobs with overlap protection.
 * Accepts optional custom handler map for deterministic tests.
 */
export async function runDueScheduledJobs(opts: {
  workerId: string;
  jobKeys?: ScheduledJobKey[];
  outboxPruneOlderThanHours?: number;
  leaseSeconds?: number;
  handlers?: Partial<Record<ScheduledJobKey, () => Promise<Record<string, number | string | boolean>>>>;
}): Promise<ScheduledJobTickResult> {
  const keys: ScheduledJobKey[] = opts.jobKeys ?? [
    "retention_sweep",
    "outbox_prune",
    "connector_freshness_check",
    "rate_limit_prune",
    "token_and_session_cleanup"
  ];
  const executed: ScheduledJobTickResult["executed"] = [];

  for (const jobKey of keys) {
    const claim = await claimScheduledJobLease(jobKey, opts.workerId, opts.leaseSeconds ?? DEFAULT_LEASE_SECONDS);
    if (!claim) continue;

    const started = Date.now();
    try {
      const custom = opts.handlers?.[jobKey];
      const summary = custom
        ? await custom()
        : await executeScheduledJobHandler(jobKey, { outboxPruneOlderThanHours: opts.outboxPruneOlderThanHours });
      const durationMs = Math.max(0, Date.now() - started);
      await completeScheduledJobLease(claim, { ok: true, durationMs, summary });
      executed.push({
        jobKey,
        status: "SUCCESS",
        durationMs,
        requestId: claim.requestId,
        errorCode: null,
        summary
      });
    } catch {
      const durationMs = Math.max(0, Date.now() - started);
      const errorCode = "JOB_EXECUTION_FAILED";
      await completeScheduledJobLease(claim, { ok: false, durationMs, errorCode });
      executed.push({
        jobKey,
        status: "FAILED",
        durationMs,
        requestId: claim.requestId,
        errorCode,
        summary: {}
      });
    }
  }

  return { executed };
}

/**
 * Lists scheduled jobs for GET /api/v2/ops/jobs (safe operational metadata only).
 */
export async function listScheduledJobs(): Promise<ScheduledJobView[]> {
  if (!(await checkPgHealth())) {
    return Array.from(memJobs.values());
  }
  try {
    return await withWorker(async (tx) => {
      const res = await tx.q(
        `SELECT job_key, description, interval_seconds, enabled, state, locked_by, lease_expires_at,
                last_run_at, next_run_at, last_status, last_duration_ms, last_summary,
                last_error_code, last_request_id
         FROM scheduled_job
         ORDER BY job_key ASC`
      );
      return res.rows.map((r: any) => ({
        jobKey: String(r.job_key),
        description: String(r.description),
        intervalSeconds: Number(r.interval_seconds),
        enabled: Boolean(r.enabled),
        state: r.state as ScheduledJobView["state"],
        lockedBy: r.locked_by ?? null,
        leaseExpiresAt: r.lease_expires_at ?? null,
        lastRunAt: r.last_run_at ?? null,
        nextRunAt: r.next_run_at ?? null,
        lastStatus: (r.last_status ?? null) as ScheduledJobView["lastStatus"],
        lastDurationMs: r.last_duration_ms != null ? Number(r.last_duration_ms) : null,
        lastSummary: (r.last_summary && typeof r.last_summary === "object") ? r.last_summary : {},
        errorCode: r.last_error_code ?? null,
        requestId: r.last_request_id ?? null
      }));
    });
  } catch {
    // Graceful fallback if migration 0098 has not been applied yet on a local dev DB
    return Array.from(memJobs.values());
  }
}
