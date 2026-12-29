// backend/src/worker/live-metrics.ts
// Live operational state for the API process (/metrics, /api/v2/ops/alerts, /api/v2/admin/overview).
//
// The worker daemon runs in its own container, so the in-process worker metrics and the stale-connector
// gauge stay at their defaults inside the API. Every monitoring surface reads the outbox, dead-letter and
// connector freshness from PostgreSQL through this one function, so they all report the same numbers.

import type { AppConfig } from "../platform/config";
import { getObjectStore } from "../platform/object-store";
import { withWorker, isPostgresRequired } from "../platform/db/with-tenant";
import type { DependencyHealthLike } from "../platform/monitoring";
import { checkPgHealthSafe } from "../routes/helpers";
import { getWorkerMetrics, type WorkerMetrics } from "./daemon";
import { runConnectorFreshnessCheck } from "./scheduler";

export interface LiveOperationalState {
  workerMetrics: WorkerMetrics;
  deps: DependencyHealthLike;
  objectStoreDetail: string;
}

/**
 * Worker metrics as seen from the API process: queue, dead letters and liveness come from PostgreSQL.
 * Liveness is inferred from the last completed scheduled job (only the worker writes it), so a dead worker
 * shows as STOPPED after twice the shortest job interval plus a minute. Counters such as totalProcessed
 * remain in-process values.
 */
export async function readLiveWorkerMetrics(pgOk: boolean): Promise<WorkerMetrics> {
  const local = getWorkerMetrics();
  if (!pgOk) return local;
  try {
    const live = await withWorker(async (tx) => {
      const pendingRes = await tx.q(
        `SELECT count(*)::int AS cnt,
                COALESCE(EXTRACT(EPOCH FROM (now() - MIN(created_at))) * 1000, 0)::bigint AS lag_ms
         FROM outbox_event
         WHERE published_at IS NULL AND (state = 'PENDING' OR state = 'PROCESSING')`
      );
      const dlqRes = await tx.q(
        `SELECT count(*)::int AS cnt FROM dead_letter_event WHERE replayed_at IS NULL`
      );
      const jobRes = await tx.q(
        `SELECT MAX(last_run_at) AS last_run_at,
                COALESCE(
                  MAX(last_run_at) > now() - (2 * MIN(interval_seconds) FILTER (WHERE enabled) + 60) * interval '1 second',
                  false
                ) AS alive,
                count(*) FILTER (WHERE enabled AND last_status = 'FAILED')::int AS failed
         FROM scheduled_job`
      );
      return {
        queueDepth: Number(pendingRes.rows[0]?.cnt || 0),
        queueLagMs: Math.max(0, Number(pendingRes.rows[0]?.lag_ms || 0)),
        totalDeadLetters: Number(dlqRes.rows[0]?.cnt || 0),
        lastRunAt: jobRes.rows[0]?.last_run_at ? new Date(jobRes.rows[0].last_run_at).toISOString() : null,
        alive: jobRes.rows[0]?.alive === true,
        failedScheduledJobs: Number(jobRes.rows[0]?.failed || 0)
      };
    });
    const { alive, lastRunAt, ...queue } = live;
    // A worker running inside this process is authoritative
    if (local.state === "RUNNING") return { ...local, ...queue };
    return { ...local, ...queue, state: alive ? "RUNNING" : "STOPPED", heartbeatAt: lastRunAt, lastRunAt };
  } catch {
    return local; // Keep the in-process values if the queries are unavailable
  }
}

export async function collectLiveOperationalState(cfg: AppConfig): Promise<LiveOperationalState> {
  const [objectStoreHealth, pgOk] = await Promise.all([
    getObjectStore(cfg).health(),
    checkPgHealthSafe()
  ]);

  const workerMetrics = await readLiveWorkerMetrics(pgOk);
  if (pgOk) {
    try {
      // Refreshes the stale-connector gauge read by the alert evaluator and the Prometheus renderer
      await runConnectorFreshnessCheck();
    } catch {
      // Keep the previous gauge value if the freshness view is unavailable
    }
  }

  return {
    workerMetrics,
    deps: {
      databaseOk: pgOk,
      databaseRequired: isPostgresRequired(),
      objectStoreOk: objectStoreHealth.ok,
      objectStoreMode: cfg.objectStoreMode
    },
    objectStoreDetail: objectStoreHealth.detail
  };
}
