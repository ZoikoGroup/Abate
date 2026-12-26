// backend/src/domains/lifecycle/erase.ts
import crypto from "node:crypto";
import { runCommand, computeRequestHash, Actor } from "../../platform/command";
import { AppError } from "../../platform/errors";
import { loadConfig } from "../../platform/config";
import { AuthenticatedIdentity } from "../tenant/auth";
import { RightsRequestInput, RightsRequestInputSchema } from "../../contracts/governance";
import { holdCovers, HoldRow } from "./policy";
import { purgeWithTombstones, finalizePurge, requireRetentionAdmin, lockLifecycle, type PurgePostCommit } from "./retention";
import { derivePseudonym, deriveTenantPseudonymKey } from "../work/pseudonym";
import { withIdentity } from "../../platform/db/with-tenant";

const cfg = loadConfig();

export interface ErasureReceipt {
  requestId: string;
  status: "COMPLETED";
  // Facts found for the subject (deleted + held). 0 means nothing is held under this identifier:
  // usually a mistyped ID, so callers must surface it instead of reporting a successful erasure.
  matched: number;
  deleted: number;
  verified: number;
  heldExceptions: number;
  completedAt: string;
}

/**
 * Subject rights request (GDPR Art 17 erasure), Playbook B5 §4 Step 9.
 * - Facts under an active legal hold are kept and reported as exceptions; held data is never claimed deleted.
 * - Every other fact for the subject goes through the same tombstone -> guarded delete -> re-read
 *   verification as retention, so the result is proven, and re-delivery by the source is refused.
 */
export async function requestErasure(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  input: RightsRequestInput;
  idempotencyKey: string | null | undefined;
}) {
  requireRetentionAdmin(args.actor, "rights_request.erase", args.who.purpose);
  const input = RightsRequestInputSchema.parse(args.input);
  if (!args.idempotencyKey) {
    throw new AppError("VALIDATION", "Header 'Idempotency-Key' is required for all state-changing commands.");
  }
  const tenantSecret = deriveTenantPseudonymKey(cfg.pseudonymSecret, args.who.tenantId);
  // Same derivation as ingest, so an employee ID resolves to the pseudonym their facts are stored under
  const subjectPseudonym = input.subjectRef ? derivePseudonym(tenantSecret, input.subjectRef) : input.subjectPseudonym!;

  let postCommit: PurgePostCommit | null = null;
  const out = await runCommand<ErasureReceipt>({
    tenantId: args.who.tenantId,
    operation: "rights_request.erase",
    idempotencyKey: args.idempotencyKey,
    requestHash: computeRequestHash(input),
    actor: args.actor,
    body: async (tx) => {
      await lockLifecycle(tx);
      const requestId = crypto.randomUUID();
      // Filter in SQL (was: load the tenant's entire fact ledger, then filter in JS); the JS check stays as a guard
      const facts = (await tx.q("SELECT * FROM work_fact_revision WHERE subject_pseudonym = $1", [subjectPseudonym])).rows
        .filter((f: any) => f.subject_pseudonym === subjectPseudonym);
      const holds: HoldRow[] = (await tx.q("SELECT * FROM legal_hold WHERE released_at IS NULL")).rows;

      const held = facts.filter((f: any) => holds.some(h => holdCovers(h, "WORK_FACT", f.connection_id)));
      const toDelete = facts.filter((f: any) => !held.includes(f));

      const purged = await purgeWithTombstones(tx, toDelete, {
        runId: requestId,
        category: "WORK_FACT",
        tenantSecret
      });
      const verified = purged.verified;
      postCommit = purged.postCommit;

      const completedAt = new Date().toISOString();
      await tx.q(
        `INSERT INTO rights_request (
          id, tenant_id, subject_pseudonym, status, deleted_count, held_exceptions, requested_at, completed_at
        ) VALUES ($1, $2, $3, 'COMPLETED', $4, $5, $6, $7)`,
        [requestId, tx.tenantId, subjectPseudonym, verified, held.length, completedAt, completedAt]
      );

      return {
        result: { requestId, status: "COMPLETED", matched: facts.length, deleted: toDelete.length, verified, heldExceptions: held.length, completedAt },
        audit: {
          purpose: args.who.purpose,
          command: "rights_request.erase",
          resourceType: "rights_request",
          resourceId: requestId,
          result: "SUCCESS" as const,
          evidenceRefs: [`rights_request/${requestId}`]
        },
        events: [{
          aggregate: "rights_request",
          aggregateId: requestId,
          aggregateVersion: 1,
          eventType: "rights_request.completed",
          schemaVersion: "v1.0",
          purpose: args.who.purpose,
          refs: [`rights_request/${requestId}`]
        }]
      };
    }
  });
  await finalizePurge(postCommit);

  // identity_map is deliberately isolated from the application role because it holds the raw
  // subject reference. Once the erasure transaction has committed, remove every link for this
  // pseudonym through the identity role as part of the same API request. The operation is
  // idempotent, so retries and completed-request replays remain safe.
  await withIdentity(args.who.tenantId, async (identityTx) => {
    await identityTx.q(
      `DELETE FROM identity_map
       WHERE tenant_id = $1 AND subject_pseudonym = $2`,
      [identityTx.tenantId, subjectPseudonym]
    );
  });
  return out;
}
