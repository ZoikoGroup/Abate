// backend/src/platform/command.ts
import crypto from "node:crypto";
import { withTenant, withPerformance, Tx } from "./db/with-tenant";
import { AppError } from "./errors";
import { canonicalJson } from "./canonical";

export interface Actor {
  principalId: string;
  tenantId: string;
  memberships: Array<{
    organization_id: string;
    domain_role: string;
  }>;
}

export interface AuditInput {
  purpose: string;
  command: string;
  resourceType: string;
  resourceId: string;
  resourceVersion?: number;
  result: "SUCCESS" | "DENIED" | "FAILED";
  evidenceRefs?: string[];
}

export interface OutboxInput {
  aggregate: string;
  aggregateId: string;
  aggregateVersion: number;
  eventType: string;
  schemaVersion: string;
  purpose: string;
  refs?: string[];
}

export function computeRequestHash(payload: any): string {
  // canonicalJson sorts keys at every depth; a JSON.stringify replacer array would silently drop nested keys
  // and make {a:{x:1}} and {a:{x:2}} hash identically (idempotency replay instead of 409)
  const normalized = canonicalJson(payload ?? null);
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ensures an identifier written to PostgreSQL `uuid` columns (audit_event.resource_id, outbox_event.aggregate_id)
 * is always a valid RFC-4122 UUID. Preserves valid UUIDs unchanged and deterministically hashes text keys (such as
 * outcome_definition keys like `OUTCOME_SIM_WORKLOAD`) into a valid v5-shaped UUID.
 */
export function toPgUuid(id: string): string {
  if (UUID_REGEX.test(id)) {
    return id;
  }
  const hex = crypto.createHash("sha256").update(`abate:uuid:${id}`).digest("hex");
  const versionByte = `5${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  const variantPart = `${variantNibble}${hex.slice(17, 20)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${versionByte}-${variantPart}-${hex.slice(20, 32)}`;
}

export async function writeAudit(tx: Tx, actor: Actor, audit: AuditInput): Promise<void> {
  await tx.q(
    `INSERT INTO audit_event (tenant_id, actor_id, purpose, command, resource_type, resource_id, resource_version, result, evidence_refs)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      tx.tenantId,
      actor.principalId,
      audit.purpose,
      audit.command,
      audit.resourceType,
      toPgUuid(audit.resourceId),
      audit.resourceVersion || 1,
      audit.result,
      JSON.stringify(audit.evidenceRefs || [])
    ]
  );
}

async function writeOutbox(tx: Tx, event: OutboxInput): Promise<void> {
  const eventId = crypto.randomUUID();
  await tx.q(
    `INSERT INTO outbox_event (id, tenant_id, aggregate, aggregate_id, aggregate_version, event_type, schema_version, purpose, refs)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      eventId,
      tx.tenantId,
      event.aggregate,
      toPgUuid(event.aggregateId),
      event.aggregateVersion,
      event.eventType,
      event.schemaVersion,
      event.purpose,
      JSON.stringify(event.refs || [])
    ]
  );
}

/**
 * runCommand: Atomic execution pipeline providing Idempotency + Audit Log + Outbox in one transaction.
 */
export async function runCommand<T>(args: {
  tenantId: string;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  actor: Actor;
  expectedVersion?: number;
  poolRole?: "app" | "performance";
  sanitizeForIdempotency?: (result: T) => unknown;
  body: (tx: Tx) => Promise<{ result: T; audit: AuditInput; events: OutboxInput[] }>;
}): Promise<{ status: number; body: T }> {
  const runner = args.poolRole === "performance" ? withPerformance : withTenant;
  return runner(args.tenantId, async (tx) => {
    // 1. Claim the key; primary key (tenant_id, operation, idempotency_key) serializes concurrent attempts
    const claim = await tx.q(
      `INSERT INTO idempotency_record (tenant_id, operation, idempotency_key, request_hash, status)
       VALUES ($1, $2, $3, $4, 'IN_PROGRESS') ON CONFLICT DO NOTHING RETURNING 1`,
      [args.tenantId, args.operation, args.idempotencyKey, args.requestHash]
    );

    if (claim.rowCount === 0) {
      const prevRows = await tx.q(
        `SELECT request_hash, status, response_status, response_body FROM idempotency_record
         WHERE tenant_id = $1 AND operation = $2 AND idempotency_key = $3 FOR UPDATE`,
        [args.tenantId, args.operation, args.idempotencyKey]
      );

      const prev = prevRows.rows[0];
      if (!prev) {
        throw new AppError("CONFLICT", "Concurrent request encountered key collision. Reload and try again.", undefined, undefined, ["Idempotency-Key"]);
      }

      if (prev.request_hash !== args.requestHash) {
        throw new AppError("CONFLICT", "Idempotency key reused with different request payload. Reload or generate a new key.", undefined, undefined, ["Idempotency-Key"]);
      }

      if (prev.status !== "DONE") {
        throw new AppError("CONFLICT", "A request with this Idempotency-Key is currently in progress. Retry shortly.", undefined, undefined, ["Idempotency-Key"]);
      }

      // Exact replay: return saved result without executing domain body or emitting duplicate events
      return {
        status: prev.response_status || 200,
        body: prev.response_body as T
      };
    }

    // 2. Domain work (authorization, expected version checks, state mutation)
    const out = await args.body(tx);

    // 3. Audit + Outbox in the SAME transaction as the business mutation
    await writeAudit(tx, args.actor, out.audit);
    for (const e of out.events) {
      await writeOutbox(tx, e);
    }

    // 4. Persist the response for future retries (redacting one-time secrets if requested)
    const persistedBody = args.sanitizeForIdempotency ? args.sanitizeForIdempotency(out.result) : out.result;
    await tx.q(
      `UPDATE idempotency_record SET status = 'DONE', response_status = 200, response_body = $4
       WHERE tenant_id = $1 AND operation = $2 AND idempotency_key = $3`,
      [args.tenantId, args.operation, args.idempotencyKey, JSON.stringify(persistedBody)]
    );

    return { status: 200, body: out.result };
  });
}
