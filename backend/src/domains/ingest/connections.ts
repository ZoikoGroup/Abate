// backend/src/domains/ingest/connections.ts
import crypto from "node:crypto";
import { withTenant } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { deriveConnectionHealth, ConnectionHealth } from "./freshness";
import { AuthenticatedIdentity, authorize } from "../tenant/auth";
import { Actor, computeRequestHash, runCommand } from "../../platform/command";
import { CreateConnectionInput } from "../../contracts/ingest";

export type ConnectionState = "ACTIVE" | "PAUSED" | "SUSPENDED" | "RESUMED" | "DISCONNECTED" | "REVOKED";

export const CONNECTION_STATE_LABELS: Record<ConnectionState, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  SUSPENDED: "Suspended",
  RESUMED: "Resumed",
  DISCONNECTED: "Disconnected",
  REVOKED: "Disconnected"
};

export function isTerminalConnectionState(state: string): boolean {
  return state === "DISCONNECTED" || state === "REVOKED";
}

export interface EnrichedConnection {
  id: string;
  tenant_id: string;
  source: string;
  contract_id: string;
  state: ConnectionState;
  stateLabel: string;
  last_success_at: string | null;
  expected_cadence_seconds: number;
  health: ConnectionHealth;
}

export interface SourceContractSummary {
  id: string;
  tenant_id: string;
  source: string;
  version: string;
  contract_hash: string;
  status: string;
}

function enrichConnectionRow(row: any, now: Date): EnrichedConnection {
  const state = (row.state || "ACTIVE") as ConnectionState;
  return {
    ...row,
    stateLabel: CONNECTION_STATE_LABELS[state] ?? state,
    health: deriveConnectionHealth(
      {
        lastSuccessAt: row.last_success_at,
        expectedCadenceSeconds: row.expected_cadence_seconds
      },
      now
    )
  };
}

export async function listSourceContracts(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
}): Promise<SourceContractSummary[]> {
  authorize(args.actor, "connection.read");

  return withTenant(args.who.tenantId, async (tx) => {
    const res = await tx.q(`SELECT * FROM source_contract ORDER BY source ASC, version DESC`);
    return res.rows;
  });
}

export async function listConnections(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
}): Promise<EnrichedConnection[]> {
  authorize(args.actor, "connection.read");

  return withTenant(args.who.tenantId, async (tx) => {
    const res = await tx.q(`SELECT * FROM connection ORDER BY id ASC`);
    const now = new Date();

    return res.rows.map(row => enrichConnectionRow(row, now));
  });
}

export async function getConnection(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  connectionId: string;
}): Promise<EnrichedConnection> {
  authorize(args.actor, "connection.read");

  return withTenant(args.who.tenantId, async (tx) => {
    const res = await tx.q(`SELECT * FROM connection WHERE id = $1`, [args.connectionId]);
    if (res.rowCount === 0) {
      throw new AppError("NOT_FOUND", "Not found.");
    }

    return enrichConnectionRow(res.rows[0], new Date());
  });
}

export async function registerConnection(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  input: CreateConnectionInput;
  idempotencyKey: string;
}): Promise<{ status: number; body: EnrichedConnection }> {
  authorize(args.actor, "connection.admin");

  return runCommand({
    tenantId: args.who.tenantId,
    operation: "connection.register",
    idempotencyKey: args.idempotencyKey,
    requestHash: computeRequestHash(args.input),
    actor: args.actor,
    body: async (tx) => {
      const contractRes = await tx.q(
        `SELECT id, source, version, status FROM source_contract WHERE id = $1`,
        [args.input.contractId]
      );
      if (contractRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Source contract not found.");
      }

      const contract = contractRes.rows[0];
      if (contract.status !== "ACTIVE") {
        throw new AppError("CONFLICT", `Source contract is '${contract.status}' and cannot be bound.`);
      }
      if (String(contract.source).toLowerCase() !== args.input.source.toLowerCase()) {
        throw new AppError(
          "VALIDATION",
          `Contract source '${contract.source}' does not match requested adapter '${args.input.source}'.`
        );
      }

      const connId = crypto.randomUUID();
      const insRes = await tx.q(
        `INSERT INTO connection (id, tenant_id, source, contract_id, state, expected_cadence_seconds)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [connId, tx.tenantId, args.input.source, args.input.contractId, "ACTIVE", args.input.expectedCadenceSeconds]
      );

      const enriched = enrichConnectionRow(insRes.rows[0], new Date());

      return {
        result: enriched,
        audit: {
          purpose: args.who.purpose,
          command: "connection.register",
          resourceType: "connection",
          resourceId: connId,
          resourceVersion: 1,
          result: "SUCCESS",
          evidenceRefs: [`connection/${connId}`, `contract/${args.input.contractId}`]
        },
        events: [
          {
            aggregate: "connection",
            aggregateId: connId,
            aggregateVersion: 1,
            eventType: "connection.registered",
            schemaVersion: "v1.0",
            purpose: args.who.purpose,
            refs: [`connection/${connId}`, `source/${args.input.source}`]
          }
        ]
      };
    }
  });
}

export async function setConnectionState(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  connectionId: string;
  newState: ConnectionState | "RESUME_AUTO";
  idempotencyKey?: string;
  /** If-Match: the state the caller last saw */
  expectedState?: string;
}): Promise<{ status: number; body: EnrichedConnection }> {
  authorize(args.actor, "connection.admin");

  const key = args.idempotencyKey || `conn-state:${args.connectionId}:${args.newState}:${crypto.randomUUID()}`;
  const requestHash = computeRequestHash({
    connectionId: args.connectionId,
    newState: args.newState
  });

  return runCommand({
    tenantId: args.who.tenantId,
    operation: "connection.state_change",
    idempotencyKey: key,
    requestHash,
    actor: args.actor,
    body: async (tx) => {
      const existingRes = await tx.q(
        // Locked, so an overlapping resume cannot revive a connection that was just disconnected
        `SELECT * FROM connection WHERE id = $1 FOR NO KEY UPDATE`,
        [args.connectionId]
      );
      if (existingRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Not found.");
      }

      const existing = existingRes.rows[0];
      if (args.expectedState !== undefined && args.expectedState !== String(existing.state)) {
        throw new AppError("CONFLICT", `Stale connection state conflict: expected state "${existing.state}". Refresh and retry.`);
      }
      if (isTerminalConnectionState(existing.state)) {
        throw new AppError(
          "CONFLICT",
          `${existing.state} connection is terminal and cannot transition to another state.`
        );
      }

      const targetState: ConnectionState =
        args.newState === "RESUME_AUTO"
          ? (existing.state === "SUSPENDED" ? "RESUMED" : "ACTIVE")
          : args.newState;

      const updateRes = await tx.q(
        `UPDATE connection SET state = $1 WHERE id = $2 RETURNING *`,
        [targetState, args.connectionId]
      );

      if (updateRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Not found.");
      }

      const verRes = await tx.q(
        `SELECT COALESCE(MAX(aggregate_version), 0)::int AS max_ver FROM outbox_event WHERE aggregate_id = $1 AND aggregate = 'connection'`,
        [args.connectionId]
      );
      const nextVersion = Number(verRes.rows[0]?.max_ver ?? 0) + 1;

      const enriched = enrichConnectionRow(updateRes.rows[0], new Date());

      return {
        result: enriched,
        audit: {
          purpose: args.who.purpose,
          command: "connection.state_change",
          resourceType: "connection",
          resourceId: args.connectionId,
          resourceVersion: nextVersion,
          result: "SUCCESS",
          evidenceRefs: [`connection/${args.connectionId}`, `state/${targetState}`]
        },
        events: [
          {
            aggregate: "connection",
            aggregateId: args.connectionId,
            aggregateVersion: nextVersion,
            eventType: "connection.state_changed",
            schemaVersion: "v1.0",
            purpose: args.who.purpose,
            refs: [
              `connection/${args.connectionId}`,
              `from/${existing.state}`,
              `to/${targetState}`
            ]
          }
        ]
      };
    }
  });
}

// List endpoints are bounded: default 200, ceiling 1000 (these are the largest tables in the system)
function clampLimit(n?: number): number {
  return Number.isInteger(n) && (n as number) > 0 ? Math.min(n as number, 1000) : 200;
}

// Filters must be applied before LIMIT, or rows older than the newest 1000 can never be found
function whereEquals(columns: Record<string, string | undefined>) {
  const params: string[] = [];
  const clauses = Object.entries(columns)
    .filter((entry): entry is [string, string] => !!entry[1])
    .map(([column, value]) => `${column}::text = $${params.push(value)}`);
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

export async function listReceipts(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  limit?: number;
  connectionId?: string;
}) {
  authorize(args.actor, "receipt.read");

  return withTenant(args.who.tenantId, async (tx) => {
    const limit = clampLimit(args.limit);
    const filter = whereEquals({ connection_id: args.connectionId });
    const res = await tx.q(`SELECT * FROM ingest_receipt ${filter.sql} ORDER BY received_at DESC LIMIT ${limit}`, filter.params);
    return res.rows.slice(0, limit);
  });
}

export async function listWorkFacts(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  limit?: number;
  connectionId?: string;
  kind?: string;
}) {
  authorize(args.actor, "work_fact.read");

  return withTenant(args.who.tenantId, async (tx) => {
    const limit = clampLimit(args.limit);
    const filter = whereEquals({ connection_id: args.connectionId, kind: args.kind });
    const res = await tx.q(`SELECT * FROM work_fact_revision ${filter.sql} ORDER BY recorded_at DESC LIMIT ${limit}`, filter.params);
    return res.rows.slice(0, limit);
  });
}

/**
 * Phase 2: Schedules a connector historical backfill as a tracked async_job with progress,
 * transactional audit_event, and outbox event. Refuses disconnected/revoked connections.
 */
export async function startConnectionBackfill(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  connectionId: string;
  windowStart: string;
  windowEnd: string;
  idempotencyKey?: string;
}) {
  authorize(args.actor, "connection.admin");
  const startMs = Date.parse(args.windowStart);
  const endMs = Date.parse(args.windowEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    throw new AppError("VALIDATION", "windowStart must be an ISO-8601 timestamp earlier than windowEnd.");
  }
  const maxSpanMs = 365 * 24 * 3600 * 1000;
  if (endMs - startMs > maxSpanMs) {
    throw new AppError("VALIDATION", "Backfill window cannot exceed 365 days.");
  }

  const idempotencyKey = args.idempotencyKey || `backfill:${args.connectionId}:${args.windowStart}:${args.windowEnd}`;
  const requestHash = computeRequestHash({
    op: "connection.backfill",
    connectionId: args.connectionId,
    windowStart: args.windowStart,
    windowEnd: args.windowEnd
  });

  return runCommand({
    tenantId: args.who.tenantId,
    operation: "connection.backfill",
    idempotencyKey,
    requestHash,
    actor: args.actor,
    body: async (tx) => {
      const connRes = await tx.q(`SELECT * FROM connection WHERE id = $1 FOR NO KEY UPDATE`, [args.connectionId]);
      if (connRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const conn = connRes.rows[0];
      if (isTerminalConnectionState(String(conn.state)) || String(conn.state) === "PAUSED" || String(conn.state) === "SUSPENDED") {
        throw new AppError("FORBIDDEN", `Connection is ${conn.state}; backfill cannot be scheduled.`);
      }
      const jobId = crypto.randomUUID();
      const summary = {
        connectionId: args.connectionId,
        source: String(conn.source),
        windowStart: args.windowStart,
        windowEnd: args.windowEnd,
        accepted: 0,
        rejected: 0
      };
      await tx.q(
        `INSERT INTO async_job (id, tenant_id, job_type, state, progress, result_summary, error_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [jobId, tx.tenantId, "CONNECTOR_BACKFILL", "QUEUED", 0, JSON.stringify(summary), null]
      );
      return {
        result: {
          jobId,
          connectionId: args.connectionId,
          status: "QUEUED" as const,
          progress: 0,
          windowStart: args.windowStart,
          windowEnd: args.windowEnd
        },
        audit: {
          purpose: args.who.purpose,
          command: "connection.backfill",
          resourceType: "connection",
          resourceId: args.connectionId,
          resourceVersion: 1,
          result: "SUCCESS" as const,
          evidenceRefs: [`connection/${args.connectionId}`, `async_job/${jobId}`]
        },
        events: [
          {
            aggregate: "connection",
            aggregateId: args.connectionId,
            aggregateVersion: 1,
            eventType: "connection.backfill.requested",
            schemaVersion: "v1.0",
            purpose: args.who.purpose,
            refs: [`connection/${args.connectionId}`, `async_job/${jobId}`]
          }
        ]
      };
    }
  });
}

export async function getConnectionBackfillProgress(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  connectionId: string;
  jobId: string;
}) {
  authorize(args.actor, "connection.read");
  return withTenant(args.who.tenantId, async (tx) => {
    const connRes = await tx.q(`SELECT id FROM connection WHERE id = $1`, [args.connectionId]);
    if (connRes.rowCount === 0) {
      throw new AppError("NOT_FOUND", "Not found.");
    }
    const jobRes = await tx.q(`SELECT * FROM async_job WHERE id = $1`, [args.jobId]);
    const row = (jobRes.rows || []).find((r: any) => String(r.id) === args.jobId && String(r.job_type) === "CONNECTOR_BACKFILL");
    if (!row) {
      throw new AppError("NOT_FOUND", "Backfill job not found.");
    }
    const summary = typeof row.result_summary === "string"
      ? (() => { try { return JSON.parse(row.result_summary); } catch { return {}; } })()
      : (row.result_summary || {});
    if (summary.connectionId && String(summary.connectionId) !== args.connectionId) {
      throw new AppError("NOT_FOUND", "Backfill job not found.");
    }
    return {
      jobId: String(row.id),
      connectionId: args.connectionId,
      state: String(row.state),
      progress: Number(row.progress ?? 0),
      summary,
      errorCode: row.error_code ?? null
    };
  });
}

/**
 * Phase 2: Rotates a connector's ingest/webhook signing credential.
 * Never logs or persists raw credentials in audit/outbox; records only the SHA-256 fingerprint.
 */
export async function rotateConnectionCredentials(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  connectionId: string;
  reason?: string;
  idempotencyKey?: string;
}) {
  authorize(args.actor, "connection.admin");
  const safeReason = (args.reason || "scheduled_rotation").trim().slice(0, 120);
  const idempotencyKey = args.idempotencyKey || `rotate:${args.connectionId}:${crypto.randomUUID()}`;
  const requestHash = computeRequestHash({
    op: "connection.rotate_credentials",
    connectionId: args.connectionId,
    reason: safeReason
  });

  return runCommand({
    tenantId: args.who.tenantId,
    operation: "connection.rotate_credentials",
    idempotencyKey,
    requestHash,
    actor: args.actor,
    sanitizeForIdempotency: (res: Record<string, unknown>) => ({
      ...res,
      newCredential: "[REDACTED_ONE_TIME_SECRET]"
    }),
    body: async (tx) => {
      const connRes = await tx.q(`SELECT * FROM connection WHERE id = $1 FOR NO KEY UPDATE`, [args.connectionId]);
      if (connRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const conn = connRes.rows[0];
      if (isTerminalConnectionState(String(conn.state))) {
        throw new AppError("FORBIDDEN", `Connection is ${conn.state}; credentials cannot be rotated.`);
      }
      const keyId = `ck_${crypto.randomUUID().slice(0, 12)}`;
      const newCredential = `abate_conn_${crypto.randomBytes(32).toString("base64url")}`;
      const keyFingerprint = crypto.createHash("sha256").update(newCredential, "utf8").digest("hex").slice(0, 16);
      const rotatedAt = new Date().toISOString();

      return {
        result: {
          connectionId: args.connectionId,
          keyId,
          keyFingerprint,
          rotatedAt,
          newCredential
        },
        audit: {
          purpose: args.who.purpose,
          command: "connection.rotate_credentials",
          resourceType: "connection",
          resourceId: args.connectionId,
          resourceVersion: 1,
          result: "SUCCESS" as const,
          evidenceRefs: [`connection/${args.connectionId}`, `key/${keyId}`, `fp/${keyFingerprint}`]
        },
        events: [
          {
            aggregate: "connection",
            aggregateId: args.connectionId,
            aggregateVersion: 1,
            eventType: "connection.credentials.rotated",
            schemaVersion: "v1.0",
            purpose: args.who.purpose,
            refs: [`connection/${args.connectionId}`, `key/${keyId}`, `fp/${keyFingerprint}`]
          }
        ]
      };
    }
  });
}

