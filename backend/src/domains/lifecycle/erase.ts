// backend/src/domains/lifecycle/erase.ts
import crypto from "node:crypto";
import { runCommand, computeRequestHash, Actor } from "../../platform/command";
import { AppError } from "../../platform/errors";
import { loadConfig } from "../../platform/config";
import { AuthenticatedIdentity } from "../tenant/auth";
import { RightsRequestInput, RightsRequestInputSchema } from "../../contracts/governance";
import { holdCovers, HoldRow } from "./policy";
import { purgeWithTombstones, finalizePurge, requireRetentionAdmin, lockLifecycle, writeRecoveryLog, type PurgePostCommit } from "./retention";
import { deriveAllPseudonymsForSubject, deriveTenantPseudonymKey, parsePseudonymVersion } from "../work/pseudonym";
import { withIdentity } from "../../platform/db/with-tenant";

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
  const runtimeCfg = loadConfig();
  const tenantSecret = deriveTenantPseudonymKey(runtimeCfg.pseudonymSecret, args.who.tenantId, runtimeCfg.pseudonymKeyVersion);
  // Same derivation as ingest (plus previous key version & pre-change unversioned v1), so an employee ID
  // or v1 pseudonym resolves to every format their facts may be stored under.
  let targetPseudonyms: string[];
  if (input.subjectRef) {
    targetPseudonyms = deriveAllPseudonymsForSubject(runtimeCfg, args.who.tenantId, input.subjectRef);
  } else {
    const rawPsn = input.subjectPseudonym!;
    const parsed = parsePseudonymVersion(rawPsn);
    targetPseudonyms = [rawPsn];
    if (parsed && parsed.version === "v1") {
      const alt = parsed.legacyUnversioned ? `v1:${parsed.digest}` : parsed.digest;
      if (!targetPseudonyms.includes(alt)) targetPseudonyms.push(alt);
    }
  }
  const subjectPseudonym = targetPseudonyms[0]!;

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
      const targetSet = new Set(targetPseudonyms);
      const facts: any[] = [];
      for (const psn of targetPseudonyms) {
        const res = await tx.q("SELECT * FROM work_fact_revision WHERE subject_pseudonym = $1", [psn]);
        for (const f of res.rows) {
          if (targetSet.has(String(f.subject_pseudonym))) facts.push(f);
        }
      }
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

  // The identity links removed below leave no trace in the database, so a restore needs this to remove
  // them again. Pseudonyms only: the employee ID is never written.
  const receipt = out.body as ErasureReceipt;
  await writeRecoveryLog(`erasures/${args.who.tenantId}/${receipt.requestId}.json`, {
    schema: "abate.erasure-log.v1",
    tenantId: args.who.tenantId,
    requestId: receipt.requestId,
    completedAt: receipt.completedAt,
    subjectPseudonyms: targetPseudonyms
  });

  // identity_map is deliberately isolated from the application role because it holds the raw
  // subject reference. Once the erasure transaction has committed, remove every link for this
  // pseudonym through the identity role as part of the same API request. The operation is
  // idempotent, so retries and completed-request replays remain safe.
  await withIdentity(args.who.tenantId, async (identityTx) => {
    for (const psn of targetPseudonyms) {
      await identityTx.q(
        `DELETE FROM identity_map
         WHERE tenant_id = $1 AND subject_pseudonym = $2`,
        [identityTx.tenantId, psn]
      );
    }
  });
  return out;
}
