// backend/src/domains/ingest/ingest-batch.ts
import crypto from "node:crypto";
import { withTenant, withIdentity, withProtectedCompute } from "../../platform/db/with-tenant";
import { runCommand, computeRequestHash, Actor } from "../../platform/command";
import { AppError } from "../../platform/errors";
import { AuthenticatedIdentity, authorize } from "../tenant/auth";
import { ZoikoTimeBatch } from "../../contracts/sources/zoikotime.v1";
import { CalendarCadenceBatch } from "../../contracts/sources/calendar-cadence.v1";
import { SourceAdapterName } from "../../contracts/ingest";
import { partition, partitionCalendarCadence } from "./validate";
import { derivePseudonym, deriveTenantPseudonymKey } from "../work/pseudonym";
import { recordKeyDigest } from "../work/record-key";
import { loadConfig } from "../../platform/config";
import { isKillSwitchActive } from "../ai/kill-switch";

const KILL_SWITCH_BY_SOURCE: Record<string, string> = {
  zoikotime: "connector:zoikotime",
  calendarcadence: "connector:calendar_cadence",
  calendar_cadence: "connector:calendar_cadence"
};

export interface IngestBatchArgs {
  who: AuthenticatedIdentity;
  actor: Actor;
  batch: ZoikoTimeBatch | CalendarCadenceBatch;
  idempotencyKey: string;
  connectorSource?: SourceAdapterName;
}

export async function ingestBatch(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  batch: ZoikoTimeBatch | CalendarCadenceBatch;
  idempotencyKey?: string;
  connectorSource?: SourceAdapterName;
}) {
  authorize(args.actor, "ingest.batch", { tenantId: args.who.tenantId }, args.who.purpose);

  const expectedSource: SourceAdapterName = args.connectorSource || "ZoikoTime";

  // Step 1: Strict Partitioning against the active connector contract. Never log raw payloads or error objects.
  const { ok, rejected } =
    expectedSource === "CalendarCadence"
      ? partitionCalendarCadence(args.batch.items)
      : partition(args.batch.items);

  // Batch ids are only unique per connection (as the ingest_receipt constraint says), so the key is too:
  // otherwise two connectors that both number their batches "batch-1" block each other
  const batchKey = `${args.batch.connectionId}:${args.idempotencyKey || args.batch.batchId}`;
  const requestHash = computeRequestHash({
    connectorSource: expectedSource,
    connectionId: args.batch.connectionId,
    batchId: args.batch.batchId,
    // The full item set, not just its length: the same key with different items used to replay the first
    // batch's response (silently dropping the new data) instead of returning a conflict
    items: args.batch.items
  });

  // Per-tenant HKDF-SHA256 key for versioned HMAC pseudonym & tombstone derivation
  const runtimeCfg = loadConfig();
  const tenantSecret = deriveTenantPseudonymKey(runtimeCfg.pseudonymSecret, args.who.tenantId, runtimeCfg.pseudonymKeyVersion);

  const cmdResult = await runCommand({
    tenantId: args.who.tenantId,
    operation: "ingest.batch",
    idempotencyKey: batchKey,
    requestHash,
    actor: args.actor,
    body: async (tx) => {
      // Step 2: Validate Connection exists, matches adapter source, kill switch is inactive, and connection is ACTIVE/RESUMED
      const connRes = await tx.q(
        // Locked until commit, so a pause or disconnect that has returned cannot be followed by new data
        `SELECT id, state, source FROM connection WHERE id = $1 FOR NO KEY UPDATE`,
        [args.batch.connectionId]
      );

      if (connRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", "Connection not found.");
      }

      const conn = connRes.rows[0];
      if (args.connectorSource && String(conn.source).toLowerCase() !== expectedSource.toLowerCase()) {
        throw new AppError(
          "VALIDATION",
          `Connection source mismatch: expected '${expectedSource}', got '${conn.source}'.`
        );
      }

      const normSource = String(conn.source || expectedSource).toLowerCase();
      const connectorScope = KILL_SWITCH_BY_SOURCE[normSource] || `connector:${normSource}`;
      if (await isKillSwitchActive(tx, connectorScope)) {
        throw new AppError("UNAVAILABLE", `Ingestion disabled by kill switch (${connectorScope}).`);
      }
      if (conn.state !== "ACTIVE" && conn.state !== "RESUMED") {
        throw new AppError("FORBIDDEN", `Connection is ${conn.state}; further data collection is blocked.`);
      }

      // Step 2b: Ingestion Readiness Guard — refuse until onboarding is complete and required Terms & DPA are accepted
      const onboardRes = await tx.q(
        `SELECT status FROM tenant_onboarding WHERE tenant_id = $1`,
        [args.who.tenantId]
      );
      if (!onboardRes.rowCount || onboardRes.rows[0]?.status !== "COMPLETED") {
        throw new AppError(
          "FORBIDDEN",
          "Ingestion is refused until tenant onboarding is complete."
        );
      }
      const termsRes = await tx.q(
        `SELECT doc_type FROM terms_acceptance WHERE tenant_id = $1`,
        [args.who.tenantId]
      );
      const acceptedDocs = new Set((termsRes.rows || []).map((r: any) => String(r.doc_type)));
      const missingDocs = ["TERMS_OF_SERVICE", "DPA", "PRIVACY_NOTICE"].filter((d) => !acceptedDocs.has(d));
      if (missingDocs.length > 0) {
        throw new AppError(
          "FORBIDDEN",
          `Ingestion is refused until required legal documents are accepted (${missingDocs.join(", ")}).`
        );
      }

      const receiptId = crypto.randomUUID();
      let accepted = 0;
      let duplicate = 0;
      let conflicted = 0;
      const staleSnapshotsMarked = 0;

      // Step 3a: Persist parent Ingest Receipt BEFORE inserting work_fact_revision children (FK receipt_id -> ingest_receipt.id)
      const receiptRes = await tx.q(
        `INSERT INTO ingest_receipt (id, tenant_id, connection_id, batch_id, accepted, duplicate, rejected, conflicted)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, connection_id, batch_id) DO NOTHING RETURNING id`,
        [receiptId, tx.tenantId, conn.id, args.batch.batchId, 0, 0, rejected, 0]
      );
      if (receiptRes.rowCount === 0) {
        throw new AppError(
          "CONFLICT",
          "This batch was already received on this connection under a different Idempotency-Key.",
          undefined, undefined, ["batchId"]
        );
      }

      // Step 3b: Process validated items into work_fact_revision (identity_map & metric_snapshot use their dedicated roles after commit)
      for (const item of ok) {
        const itemHash = computeRequestHash(item);
        const pseudonym = derivePseudonym(tenantSecret, item.subjectRef, runtimeCfg.pseudonymKeyVersion);
        const factId = crypto.randomUUID();

        // A record purged by retention stays purged: re-delivery is a duplicate, never a resurrection
        const keyDigest = recordKeyDigest(tenantSecret, {
          connectionId: conn.id,
          sourceRecordId: item.recordId,
          revision: item.revision
        });
        const tombstoned = await tx.q(
          `SELECT record_key_digest FROM deletion_tombstone WHERE record_key_digest = $1`,
          [keyDigest]
        );
        if (tombstoned.rows.some((t: any) => t.record_key_digest === keyDigest)) {
          duplicate++;
          continue;
        }

        const insRes = await tx.q(
          `INSERT INTO work_fact_revision (
            id, tenant_id, connection_id, source_record_id, revision,
            subject_pseudonym, start_at, end_at, work_tz, kind, payload_hash, receipt_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (tenant_id, connection_id, source_record_id, revision) DO NOTHING RETURNING 1`,
          [
            factId,
            tx.tenantId,
            conn.id,
            item.recordId,
            item.revision,
            pseudonym,
            item.startUtc,
            item.endUtc,
            item.workTz,
            item.kind,
            itemHash,
            receiptId
          ]
        );

        if (insRes.rowCount === 1) {
          accepted++;
        } else {
          // Check if it's an exact duplicate or payload conflict
          const prevRows = await tx.q(
            `SELECT payload_hash FROM work_fact_revision
             WHERE tenant_id = $1 AND connection_id = $2 AND source_record_id = $3 AND revision = $4`,
            [tx.tenantId, conn.id, item.recordId, item.revision]
          );

          if ((prevRows.rowCount ?? 0) > 0 && prevRows.rows[0].payload_hash === itemHash) {
            duplicate++;
          } else {
            conflicted++;
          }
        }
      }

      // Step 4: Update Ingest Receipt counts (stores counts only, NEVER rejected payloads)
      await tx.q(
        `UPDATE ingest_receipt SET accepted = $1, duplicate = $2, conflicted = $3 WHERE id = $4`,
        [accepted, duplicate, conflicted, receiptId]
      );

      // Step 5: Advance watermark & connection success timestamp in SAME transaction.
      // A batch with nothing usable in it is not a sync: the connection must keep ageing towards STALE
      if (accepted + duplicate > 0) {
        await tx.q(
          `UPDATE connection SET last_success_at = now() WHERE id = $1`,
          [conn.id]
        );
      }

      await tx.q(
        `INSERT INTO watermark (tenant_id, connection_id, cursor, advanced_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (tenant_id, connection_id)
         DO UPDATE SET cursor = EXCLUDED.cursor, advanced_at = EXCLUDED.advanced_at`,
        [tx.tenantId, conn.id, args.batch.batchId]
      );

      const result = {
        receiptId,
        connectionId: conn.id,
        batchId: args.batch.batchId,
        accepted,
        duplicate,
        rejected,
        conflicted,
        staleSnapshotsMarked,
        recordedAt: new Date().toISOString()
      };

      const audit = {
        purpose: args.who.purpose,
        command: "ingest.batch",
        resourceType: "ingest_receipt",
        resourceId: receiptId,
        resourceVersion: 1,
        result: "SUCCESS" as const,
        evidenceRefs: [`receipt/${receiptId}`, `batch/${args.batch.batchId}`]
      };

      const events = [
        {
          aggregate: "work_facts",
          aggregateId: receiptId,
          aggregateVersion: 1,
          eventType: "work.facts.changed",
          schemaVersion: "v1.0",
          purpose: args.who.purpose,
          refs: [`receipt/${receiptId}`, `connection/${conn.id}`]
        }
      ];

      return { result, audit, events };
    }
  });

  // The steps below need other database roles, so they run after the commit. They are worked out from the
  // request and the ledger, not from the command body, so a retry of a half-finished request completes them
  const body = cmdResult.body as { staleSnapshotsMarked: number };
  await linkIdentities(args.who.tenantId, args.batch.connectionId, ok.map((item) => ({
    subjectRef: item.subjectRef,
    pseudonym: derivePseudonym(tenantSecret, item.subjectRef, runtimeCfg.pseudonymKeyVersion)
  })));
  body.staleSnapshotsMarked = await markCorrectedPeriodsStale(
    args.who.tenantId,
    args.batch.connectionId,
    ok.filter((item) => item.revision > 1)
  );

  return cmdResult;
}

/** Links source employee ids to pseudonyms, only for pseudonyms that still have facts: never for erased people. */
async function linkIdentities(
  tenantId: string,
  connectionId: string,
  subjects: Array<{ subjectRef: string; pseudonym: string }>
): Promise<void> {
  if (subjects.length === 0) return;
  const wanted = [...new Set(subjects.map((s) => s.pseudonym))];
  const inLedger = await withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `SELECT DISTINCT subject_pseudonym FROM work_fact_revision WHERE subject_pseudonym = ANY($1::text[])`,
      [wanted]
    );
    return new Set(res.rows.map((r: any) => String(r.subject_pseudonym)));
  });
  const links = new Map(subjects.filter((s) => inLedger.has(s.pseudonym)).map((s) => [s.subjectRef, s.pseudonym]));
  if (links.size === 0) return;

  await withIdentity(tenantId, async (idTx) => {
    for (const [subjectRef, pseudonym] of links) {
      // Any conflict: the same person can arrive as two Unicode spellings of one id (same pseudonym)
      await idTx.q(
        `INSERT INTO identity_map (id, tenant_id, connection_id, source_subject_ref, subject_pseudonym)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [crypto.randomUUID(), idTx.tenantId, connectionId, subjectRef, pseudonym]
      );
    }
  });
}

/**
 * Marks snapshots stale for every period a correction touches: where the record was before as well as
 * where it is now, or a shift moved to another week would leave the old week unchanged.
 */
async function markCorrectedPeriodsStale(
  tenantId: string,
  connectionId: string,
  corrections: Array<{ recordId: string; revision: number }>
): Promise<number> {
  if (corrections.length === 0) return 0;
  return withProtectedCompute(tenantId, async (tx) => {
    let marked = 0;
    for (const item of corrections) {
      const revisions = (await tx.q(
        `SELECT * FROM work_fact_revision WHERE source_record_id = $1 AND connection_id = $2`,
        [item.recordId, connectionId]
      )).rows.filter((f: any) => f.connection_id === connectionId);
      // Only a correction that is in the ledger changes anything (not one that conflicted or was purged)
      const hash = computeRequestHash(item);
      if (!revisions.some((f: any) => Number(f.revision) === item.revision && f.payload_hash === hash)) continue;
      for (const rev of revisions) {
        const res = await tx.q(
          `UPDATE metric_snapshot SET is_stale = true
           WHERE tenant_id = $1 AND period_start <= $3 AND period_end >= $2 AND is_stale = false`,
          [tx.tenantId, rev.start_at, rev.end_at]
        );
        marked += res.rowCount ?? 0;
      }
    }
    return marked;
  });
}
