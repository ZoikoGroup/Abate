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

export async function collectLiveOperationalState(cfg: AppConfig): Promise<LiveOperationalState> {
  const [objectStoreHealth, pgOk] = await Promise.all([
    getObjectStore(cfg).health(),
    checkPgHealthSafe()
  ]);

  let workerMetrics = getWorkerMetrics();
  if (pgOk) {
    try {
      const liveQueue = await withWorker(async (tx) => {
        const pendingRes = await tx.q(
          `SELECT count(*)::int AS cnt,
                  COALESCE(EXTRACT(EPOCH FROM (now() - MIN(created_at))) * 1000, 0)::bigint AS lag_ms
           FROM outbox_event
           WHERE published_at IS NULL AND (state = 'PENDING' OR state = 'PROCESSING')`
        );
        const dlqRes = await tx.q(
          `SELECT count(*)::int AS cnt FROM dead_letter_event WHERE replayed_at IS NULL`
        );
        return {
          queueDepth: Number(pendingRes.rows[0]?.cnt || 0),
          queueLagMs: Math.max(0, Number(pendingRes.rows[0]?.lag_ms || 0)),
          totalDeadLetters: Number(dlqRes.rows[0]?.cnt || 0)
        };
      });
      workerMetrics = { ...workerMetrics, ...liveQueue };
    } catch {
      // Keep the in-process values if the queue query is unavailable
    }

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
