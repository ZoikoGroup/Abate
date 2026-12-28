// backend/src/domains/actions/dispatch.ts
import crypto from "node:crypto";
import { Tx, withTenant } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { Actor, writeAudit } from "../../platform/command";
import { AuthenticatedIdentity, authorize } from "../tenant/auth";
import { ActionAttemptView, ActionAttemptState, ActionProposalInput, ActionDispatchInput } from "../../contracts/actions";
import { assertNoKillSwitch } from "../ai/kill-switch";
import { mintGrant, verifyGrant, paramHashOf } from "./grant";
import { registerConfiguredHttpActionProviders, ActionNotSentError } from "./providers/http-action-provider";

export interface ToolSender {
  /** Throw ActionNotSentError only when the effect certainly did not happen; any other error is an unknown outcome. */
  send(
    params: Record<string, any>,
    options: { idempotencyKey: string; timeoutMs: number }
  ): Promise<{ messageId: string; status: string }>;
  lookupReceipt?(
    idempotencyKey: string
  ): Promise<{ messageId: string; status: "DELIVERED" | "NOT_FOUND" } | null>;
}

// Idempotent delivery ledger for built-in providers so reconciliation can verify provider receipts
// without ever duplicating effects on retry (Phase 6 UNKNOWN_OUTCOME reconciliation).
const providerDeliveryLedger = new Map<string, { messageId: string; status: "DELIVERED" }>();

export const toolProviders: Record<string, ToolSender> = {
  "ticket_notification": {
    async send(params, options) {
      const existing = providerDeliveryLedger.get(`ticket_notification:${options.idempotencyKey}`);
      if (existing) {
        return { messageId: existing.messageId, status: "DELIVERED" };
      }
      if (params.simulateTimeout) {
        if (params.simulateDeliveredBeforeTimeout) {
          providerDeliveryLedger.set(`ticket_notification:${options.idempotencyKey}`, {
            messageId: `ticket-msg-${crypto.randomUUID().slice(0, 8)}`,
            status: "DELIVERED"
          });
        }
        throw new Error("ETIMEDOUT: Provider connection timeout after dispatch");
      }
      const messageId = `ticket-msg-${crypto.randomUUID().slice(0, 8)}`;
      providerDeliveryLedger.set(`ticket_notification:${options.idempotencyKey}`, {
        messageId,
        status: "DELIVERED"
      });
      return { messageId, status: "DELIVERED" };
    },
    async lookupReceipt(idempotencyKey) {
      const found = providerDeliveryLedger.get(`ticket_notification:${idempotencyKey}`);
      return found ? { messageId: found.messageId, status: "DELIVERED" } : null;
    }
  },
  "calendar_window": {
    async send(_params, options) {
      const existing = providerDeliveryLedger.get(`calendar_window:${options.idempotencyKey}`);
      if (existing) {
        return { messageId: existing.messageId, status: "CREATED" };
      }
      const messageId = `cal-evt-${crypto.randomUUID().slice(0, 8)}`;
      providerDeliveryLedger.set(`calendar_window:${options.idempotencyKey}`, {
        messageId,
        status: "DELIVERED"
      });
      return { messageId, status: "CREATED" };
    },
    async lookupReceipt(idempotencyKey) {
      const found = providerDeliveryLedger.get(`calendar_window:${idempotencyKey}`);
      return found ? { messageId: found.messageId, status: "DELIVERED" } : null;
    }
  }
};

registerConfiguredHttpActionProviders(process.env, toolProviders);

const LEASE_MS = 30000;
// Terminal states in which nothing reached the provider, so a fresh attempt is safe
const RE_PROPOSABLE_STATES = ["FAILED", "BLOCKED"];
const MAX_REPROPOSALS = 20;
const PROVIDER_TIMEOUT_MS = 8000;

// External effects are owned by the people accountable for the control
const ACTION_ROLES = ["RISK_OWNER", "CONTROL_OWNER"];

function requireActionRole(actor: Actor, command: string, purpose?: string): void {
  authorize(actor, command, { tenantId: actor.tenantId }, purpose);
  if (!actor.memberships.some(m => ACTION_ROLES.includes(m.domain_role))) {
    throw new AppError("FORBIDDEN", "Only a Risk Owner or Control Owner may propose or dispatch external actions.");
  }
}

function toView(row: any): ActionAttemptView {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tool: row.tool,
    target: row.target,
    paramHash: row.param_hash,
    resourceVersion: row.resource_version,
    approvalRef: row.approval_ref,
    effectKey: row.effect_key,
    state: row.state,
    leaseOwner: row.lease_owner ?? null,
    fencingToken: Number(row.fencing_token),
    providerReceipt: row.provider_receipt,
    createdAt: new Date(row.created_at).toISOString()
  };
}

/**
 * An action may only run under a Phase 4 approval that still binds the control's CURRENT version
 * ("v4 cannot approve v5"). Returns the reason it is not valid, or null.
 */
export async function approvalProblem(tx: Tx, approvalRef: string | null | undefined, now = new Date()): Promise<string | null> {
  if (!approvalRef) return "No approval is attached to this action.";

  const approval = (await tx.q("SELECT * FROM approval WHERE id = $1", [approvalRef])).rows
    .find((a: any) => a.id === approvalRef);
  if (!approval) return "Approval not found.";
  if (approval.revoked_at) return "Approval has been revoked.";
  if (approval.expires_at && new Date(approval.expires_at) <= now) return "Approval has expired.";

  const control = (await tx.q("SELECT * FROM intervention WHERE id = $1", [approval.intervention_id])).rows
    .find((i: any) => i.id === approval.intervention_id);
  if (!control) return "Approved control not found.";
  if (control.version !== approval.approved_version || control.material_hash !== approval.approved_material_hash) {
    return "The control changed after approval; the approval no longer binds it.";
  }
  if (!["APPROVED", "SCHEDULED", "IMPLEMENTING", "IMPLEMENTED", "VERIFYING"].includes(control.state)) {
    return `The approved control is ${control.state}.`;
  }
  if (approval.approver_principal_id) {
    const nowIso = now.toISOString();
    const mRes = await tx.q(
      `SELECT domain_role FROM effective_membership
       WHERE principal_id = $1 AND valid_from <= $2 AND (valid_to IS NULL OR valid_to > $2)`,
      [approval.approver_principal_id, nowIso]
    );
    if (mRes.rowCount && mRes.rowCount > 0) {
      const stillAuthorized = mRes.rows.some((m: any) => ["APPROVER", "RISK_OWNER"].includes(String(m.domain_role)));
      if (!stillAuthorized) {
        return "Approver authority changed since approval; fresh approval is required.";
      }
    } else {
      // No active membership at all used to skip the check (fail open). Like the Phase 4 guard, a real approver
      // whose memberships have all ended no longer authorises anything.
      const pRes = await tx.q("SELECT id, active FROM principal WHERE id = $1", [approval.approver_principal_id]);
      if (pRes.rows.some((p: any) => p.id === approval.approver_principal_id)) {
        return "Approver membership ended since approval; fresh approval is required.";
      }
    }
  }
  return null;
}

async function assertToolCatalogEnabled(tx: Tx, tool: string): Promise<void> {
  const catRes = await tx.q("SELECT tool, enabled FROM tool_catalog WHERE tool = $1", [tool]).catch(() => ({ rowCount: 0, rows: [] }));
  const row = catRes.rows.find((r: any) => r.tool === tool);
  if (row && row.enabled === false) {
    throw new AppError("UNAVAILABLE", `Action tool '${tool}' is disabled in tool_catalog.`);
  }
}

export async function createActionAttempt(
  tx: Tx,
  args: {
    tool: string;
    target: string;
    params: Record<string, any>;
    resourceVersion: number;
    approvalRef?: string;
  }
): Promise<ActionAttemptView> {
  const paramHash = paramHashOf(args.params);
  // The effect is identified by what was approved (control and its approved version), not by the version number
  // the client sends: that could be changed to send the same action again, and did not tell two controls apart.
  const approval = args.approvalRef
    ? (await tx.q("SELECT * FROM approval WHERE id = $1", [args.approvalRef])).rows.find((a: any) => a.id === args.approvalRef)
    : undefined;
  const subject = approval ? `${approval.intervention_id}:v${approval.approved_version}` : `v${args.resourceVersion}`;
  const baseKey = `effect:${tx.tenantId}:${args.tool}:${args.target}:${subject}:${paramHash}`;
  // Two identical proposals at once wait here, so the second finds the first one's attempt
  await tx.q("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [baseKey]);

  // Same effect proposed again resolves to the existing attempt (stable provider idempotency key). An attempt
  // that ended FAILED or BLOCKED sent nothing (or the provider confirmed it did not execute), so re-proposing it
  // opens the next attempt in the chain (base, base#2, ...) instead of returning the dead one, which could never
  // be dispatched again. UNKNOWN_OUTCOME is never superseded: it must be reconciled first.
  let effectKey = baseKey;
  for (let n = 2; n <= MAX_REPROPOSALS + 1; n++) {
    const existing = await tx.q(
      "SELECT * FROM action_attempt WHERE tenant_id = $1 AND effect_key = $2",
      [tx.tenantId, effectKey]
    );
    const row = existing.rows.find((r: any) => r.effect_key === effectKey);
    if (!row) break;
    if (!RE_PROPOSABLE_STATES.includes(row.state)) {
      return toView(row);
    }
    effectKey = `${baseKey}#${n}`;
    if (n === MAX_REPROPOSALS + 1) {
      throw new AppError("CONFLICT", "This action has failed too many times; investigate before proposing it again.");
    }
  }

  const row = {
    id: crypto.randomUUID(),
    tenant_id: tx.tenantId,
    tool: args.tool,
    target: args.target,
    param_hash: paramHash,
    resource_version: args.resourceVersion,
    approval_ref: args.approvalRef ?? null,
    effect_key: effectKey,
    state: "PENDING",
    fencing_token: 0,
    created_at: new Date().toISOString()
  };
  await tx.q(
    `INSERT INTO action_attempt (
      id, tenant_id, tool, target, param_hash, resource_version,
      approval_ref, effect_key, state, fencing_token, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', 0, $9)`,
    [row.id, row.tenant_id, row.tool, row.target, row.param_hash, row.resource_version, row.approval_ref, row.effect_key, row.created_at]
  );
  return toView(row);
}

/**
 * Propose an external action under a valid approval and mint a grant bound to this exact attempt.
 */
export async function proposeAction(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  input: ActionProposalInput;
  runId?: string;
}): Promise<{ attempt: ActionAttemptView; grantToken: string }> {
  requireActionRole(args.actor, "action.propose", args.who.purpose);
  const input = ActionProposalInput.parse(args.input);

  const attempt = await withTenant(args.who.tenantId, async (tx) => {
    await assertToolCatalogEnabled(tx, input.tool);
    const problem = await approvalProblem(tx, input.approvalRef);
    if (problem) throw new AppError("FORBIDDEN", problem);
    const created = await createActionAttempt(tx, input);
    await auditAction(tx, { actor: args.actor, purpose: args.who.purpose }, "action.propose", created.id, "SUCCESS", [`approval/${input.approvalRef}`]);
    return created;
  });

  const grantToken = mintGrant({
    tenantId: args.who.tenantId,
    actor: args.actor.principalId,
    attemptId: attempt.id,
    ...(args.runId ? { runId: args.runId } : {}),
    tool: attempt.tool,
    paramHash: attempt.paramHash,
    target: attempt.target,
    resourceVersion: attempt.resourceVersion,
    // Bind the grant to the approval the attempt actually carries (dispatch verifies against the stored attempt)
    approvalRef: attempt.approvalRef ?? input.approvalRef
  });

  return { attempt, grantToken };
}

export interface DispatchResult {
  state: ActionAttemptState;
  fencingToken: number;
  receipt?: any;
  error?: string;
}

/** Who asked for an external effect. Calls from HTTP always carry it. */
export interface ActionAudit {
  actor: Actor;
  purpose: string;
}

async function auditAction(
  tx: Tx,
  audit: ActionAudit | undefined,
  command: "action.propose" | "action.dispatch" | "action.reconcile",
  attemptId: string,
  result: "SUCCESS" | "DENIED" | "FAILED",
  refs: string[] = []
): Promise<void> {
  if (!audit) return;
  await writeAudit(tx, audit.actor, {
    purpose: audit.purpose,
    command,
    resourceType: "action_attempt",
    resourceId: attemptId,
    result,
    evidenceRefs: [`action_attempt/${attemptId}`, ...refs]
  });
}

async function recordOutcome(
  tenantId: string,
  attemptId: string,
  fencingToken: number,
  state: ActionAttemptState,
  receipt: unknown,
  audit?: ActionAudit,
  command: "action.dispatch" | "action.reconcile" = "action.dispatch"
): Promise<boolean> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.q(
      `UPDATE action_attempt SET state = $1, provider_receipt = $2 WHERE id = $3 AND tenant_id = $4 AND fencing_token = $5`,
      [state, JSON.stringify(receipt), attemptId, tenantId, fencingToken]
    );
    const written = (res.rowCount ?? 0) > 0;
    if (written) await auditAction(tx, audit, command, attemptId, state === "SUCCEEDED" ? "SUCCESS" : "FAILED", [`outcome/${state}`]);
    return written;
  });
}

/**
 * Three steps so a database rollback can never erase a real-world effect:
 *  1. claim a lease (PENDING, or an expired lease) with fencing_token + 1, re-check approval and kill switches; commit
 *  2. call the provider OUTSIDE any transaction, with the stable effect_key as its idempotency key
 *  3. record the outcome only if our fencing token is still current
 * A timeout is UNKNOWN_OUTCOME (never retried blindly).
 */
export async function dispatchAttempt(
  tenantId: string,
  attemptId: string,
  params: Record<string, any>,
  opts: { workerId?: string; now?: Date; audit?: ActionAudit } = {}
): Promise<DispatchResult> {
  const workerId = opts.workerId ?? "worker-1";
  const now = opts.now ?? new Date();

  const claimed = await withTenant(tenantId, async (tx) => {
    const claim = await tx.q(
      `UPDATE action_attempt
       SET state = 'LEASED', lease_owner = $1, lease_expires_at = $2, fencing_token = fencing_token + 1
       WHERE id = $3 AND tenant_id = $4 AND (state = 'PENDING' OR (state = 'LEASED' AND lease_expires_at < $5))
       RETURNING *`,
      [workerId, new Date(now.getTime() + LEASE_MS).toISOString(), attemptId, tenantId, now.toISOString()]
    );
    if (!claim.rowCount) {
      throw new AppError("CONFLICT", "Could not claim action attempt: it is leased by another worker or already finished.");
    }
    const attempt = claim.rows[0];
    const fencingToken = Number(attempt.fencing_token);

    if (paramHashOf(params) !== attempt.param_hash) {
      throw new AppError("FORBIDDEN", "Mutated action parameters detected: parameters do not match the proposed attempt.");
    }

    const problem = await approvalProblem(tx, attempt.approval_ref, now);
    if (problem) {
      await tx.q(
        `UPDATE action_attempt SET state = $1, provider_receipt = $2 WHERE id = $3 AND tenant_id = $4 AND fencing_token = $5`,
        ["BLOCKED", JSON.stringify({ blocked: problem }), attemptId, tenantId, fencingToken]
      );
      await auditAction(tx, opts.audit, "action.dispatch", attemptId, "DENIED", ["outcome/BLOCKED"]);
      return { attempt, fencingToken, blocked: problem };
    }

    // Throwing here rolls the lease back to PENDING: nothing was sent
    await assertToolCatalogEnabled(tx, attempt.tool);
    await assertNoKillSwitch(tx, [`tool:${attempt.tool}`]);
    // Committed before anything is sent, so the trail exists even if the process dies during the call
    await auditAction(tx, opts.audit, "action.dispatch", attemptId, "SUCCESS", ["state/LEASED"]);
    return { attempt, fencingToken, blocked: null as string | null };
  });

  if (claimed.blocked) {
    return { state: "BLOCKED", fencingToken: claimed.fencingToken, error: claimed.blocked };
  }

  const sender = toolProviders[claimed.attempt.tool];
  if (!sender) {
    await recordOutcome(tenantId, attemptId, claimed.fencingToken, "FAILED", { error: "TOOL_NOT_INSTALLED" }, opts.audit);
    throw new AppError("NOT_FOUND", `Tool provider ${claimed.attempt.tool} is not installed or enabled.`);
  }

  let state: ActionAttemptState;
  let receipt: any;
  let error: string | undefined;
  try {
    receipt = await Promise.race([
      sender.send(params, { idempotencyKey: claimed.attempt.effect_key, timeoutMs: PROVIDER_TIMEOUT_MS }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ETIMEDOUT: provider did not answer in time")), PROVIDER_TIMEOUT_MS).unref())
    ]);
    state = "SUCCEEDED";
  } catch (err: any) {
    error = String(err?.message ?? err);
    state = err instanceof ActionNotSentError ? "FAILED" : "UNKNOWN_OUTCOME";
    receipt = { error };
  }

  if (!(await recordOutcome(tenantId, attemptId, claimed.fencingToken, state, receipt, opts.audit))) {
    throw new AppError("CONFLICT", "Fencing token mismatch: a newer worker has taken over this action attempt.");
  }
  return { state, fencingToken: claimed.fencingToken, ...(state === "SUCCEEDED" ? { receipt } : { error }) };
}

/**
 * HTTP-facing dispatch: the grant must be valid for this tenant and this attempt, and tool, target and
 * parameters are taken from the stored attempt, never from the request.
 */
export async function dispatchAction(args: {
  who: AuthenticatedIdentity;
  actor: Actor;
  attemptId: string;
  input: ActionDispatchInput;
}): Promise<DispatchResult> {
  requireActionRole(args.actor, "action.dispatch", args.who.purpose);
  const input = ActionDispatchInput.parse(args.input);
  if (!input.grantToken) {
    throw new AppError("FORBIDDEN", "Action dispatch requires a signed action grant token.");
  }

  const attempt = await withTenant(args.who.tenantId, async (tx) =>
    (await tx.q("SELECT * FROM action_attempt WHERE id = $1", [args.attemptId])).rows.find((a: any) => a.id === args.attemptId)
  );
  if (!attempt) {
    throw new AppError("NOT_FOUND", "Not found.");
  }

  verifyGrant(input.grantToken, {
    tool: attempt.tool,
    target: attempt.target,
    params: input.params,
    resourceVersion: attempt.resource_version,
    tenantId: args.who.tenantId,
    attemptId: attempt.id,
    approvalRef: attempt.approval_ref
  });

  return dispatchAttempt(args.who.tenantId, attempt.id, input.params, { audit: { actor: args.actor, purpose: args.who.purpose } });
}

/**
 * Reconciles an UNKNOWN_OUTCOME action attempt against the external provider's receipt ledger
 * BEFORE any retry is permitted (Phase 6 §3 Step 9). If the provider accepted the original
 * idempotencyKey before the network timeout, transitions to SUCCEEDED with zero duplicate send.
 */
export async function reconcileUnknownOutcome(
  tenantId: string,
  attemptId: string,
  audit?: ActionAudit
): Promise<DispatchResult> {
  if (audit) {
    requireActionRole(audit.actor, "action.dispatch", audit.purpose);
  }
  const attempt = await withTenant(tenantId, async (tx) =>
    (await tx.q("SELECT * FROM action_attempt WHERE id = $1", [attemptId])).rows.find((a: any) => a.id === attemptId)
  );
  if (!attempt) {
    throw new AppError("NOT_FOUND", "Action attempt not found.");
  }
  if (attempt.state !== "UNKNOWN_OUTCOME") {
    throw new AppError("CONFLICT", `Action attempt is in state '${attempt.state}', not UNKNOWN_OUTCOME.`);
  }

  const fencingToken = Number(attempt.fencing_token);
  const sender = toolProviders[attempt.tool];
  const held = () => withTenant(tenantId, (tx) => auditAction(tx, audit, "action.reconcile", attemptId, "FAILED", ["outcome/UNKNOWN_OUTCOME"]));
  if (!sender?.lookupReceipt) {
    await held();
    return {
      state: "UNKNOWN_OUTCOME",
      fencingToken,
      error: "Provider does not expose receipt lookup; held for human investigation."
    };
  }

  const receipt = await sender.lookupReceipt(attempt.effect_key);
  if (!receipt) {
    await held();
    return {
      state: "UNKNOWN_OUTCOME",
      fencingToken,
      error: "Provider receipt indeterminate; held for human investigation."
    };
  }

  if (receipt.status === "DELIVERED") {
    if (!(await recordOutcome(tenantId, attemptId, fencingToken, "SUCCEEDED", {
      ...receipt,
      reconciled: true
    }, audit, "action.reconcile"))) {
      throw new AppError("CONFLICT", "Fencing token mismatch: a newer worker has taken over this action attempt.");
    }
    return { state: "SUCCEEDED", fencingToken, receipt: { ...receipt, reconciled: true } };
  }

  if (!(await recordOutcome(tenantId, attemptId, fencingToken, "FAILED", {
    ...receipt,
    reconciled: true
  }, audit, "action.reconcile"))) {
    throw new AppError("CONFLICT", "Fencing token mismatch: a newer worker has taken over this action attempt.");
  }
  return { state: "FAILED", fencingToken, error: "Provider confirmed effect was not executed; safe to re-propose." };
}
