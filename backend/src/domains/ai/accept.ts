// backend/src/domains/ai/accept.ts
import crypto from "node:crypto";
import { Tx } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { Actor } from "../../platform/command";
import { materialHash } from "../control";
import { resolvePolicy, recordDecisionEnvelope } from "../lifecycle";

export async function acceptAiRun(
  tx: Tx,
  actor: Actor,
  runId: string,
  options?: {
    hazardId?: string;
    causeStatement?: string;
    causeId?: string;
    controlScope?: string;
    controlObjective?: string;
    dueDate?: string;
  }
): Promise<{
  runId: string;
  status: "ACCEPTED";
  createdResourceId?: string;
  decisionRef: string;
  envelopeId?: string;
}> {
  const res = await tx.q(
    // Locked, so a second accept or discard waits and then sees the new status
    "SELECT * FROM ai_run WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    [runId, tx.tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError("NOT_FOUND", "AI run not found.");
  }
  const run = res.rows[0];
  if (run.status !== "PROPOSED") {
    throw new AppError("CONFLICT", `Cannot accept AI run with status ${run.status}.`);
  }

  // Update run status to ACCEPTED
  await tx.q("UPDATE ai_run SET status = 'ACCEPTED' WHERE id = $1", [runId]);

  // Phase 6 Step 7: Record Decision Envelope binding ai_run, model_ref, and prompt_version
  const polRes = await resolvePolicy(tx, {
    tenantId: tx.tenantId,
    feature: "AI_EXPLANATION",
    at: new Date()
  });
  const envelope = await recordDecisionEnvelope(tx, {
    decisionType: "AI_PROPOSAL_ACCEPT",
    resourceId: runId,
    resolution: polRes,
    modelPromptVersions: {
      [String(run.use_case_key || "ai_use_case")]: `${String(run.model_ref || "unknown")}:${String(run.prompt_version || "v1")}`
    }
  });

  let createdResourceId: string | undefined = undefined;
  const rawOutput = typeof run.output === "string" ? JSON.parse(run.output) : run.output;

  if (options?.hazardId) {
    const hRes = await tx.q("SELECT id FROM hazard WHERE id = $1 AND tenant_id = $2", [options.hazardId, tx.tenantId]);
    if (!hRes.rows.some((h: any) => h.id === options.hazardId)) {
      throw new AppError("NOT_FOUND", "Hazard not found.");
    }
  }

  if (options && options.hazardId && run.use_case_key === "draft_control") {
    const scope = options.controlScope || rawOutput?.title || "AI-drafted organizational work-design control";
    const objective = options.controlObjective || rawOutput?.claims?.[0]?.text || "Reduce systemic workload friction";
    const dueDate = options.dueDate || new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    // Same invariant as POST /controls (hasHazardAndAcceptedCause): the cause must be this hazard's and accepted.
    // The lookup used status 'ACCEPTED', which the schema never allows (REVIEWED_ACCEPTED), so it never matched.
    const cRes = await tx.q("SELECT * FROM cause WHERE hazard_id = $1 AND tenant_id = $2", [options.hazardId, tx.tenantId]);
    const accepted = cRes.rows.filter((c: any) => c.hazard_id === options.hazardId && c.status === "REVIEWED_ACCEPTED");
    const cause = options.causeId ? accepted.find((c: any) => c.id === options.causeId) : accepted[0];
    if (!cause) {
      // Throwing rolls the accept back: the run stays PROPOSED instead of reporting ACCEPTED with no control
      throw new AppError(
        "CONFLICT",
        options.causeId
          ? "The cause must belong to this hazard and be accepted before an AI-drafted control can be created."
          : "This hazard has no accepted cause; accept a cause before creating an AI-drafted control."
      );
    }
    // verification_plan is NOT NULL; an empty plan is pinned later (verification/pin) like any other control
    const verificationPlan = {};
    const controlId = crypto.randomUUID();
    const mHash = materialHash({
      hazardId: options.hazardId,
      causeId: cause.id,
      scope,
      objective,
      ownerPrincipalId: actor.principalId,
      dueDate,
      verificationPlan
    });
    await tx.q(
      `INSERT INTO intervention (id, tenant_id, hazard_id, cause_id, scope, objective, owner_principal_id, due_date, verification_plan, state, version, material_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PROPOSED', 1, $10)`,
      [controlId, tx.tenantId, options.hazardId, cause.id, scope, objective, actor.principalId, dueDate, verificationPlan, mHash]
    );
    createdResourceId = controlId;
  } else if (options && options.hazardId) {
    // If a hazardId is provided, create a PROPOSED cause in the hazard domain
    const statement = options.causeStatement || (rawOutput?.claims?.[0]?.text) || "AI-drafted organizational risk hypothesis";
    const causeId = crypto.randomUUID();

    // cause has no proposer columns; who accepted the AI draft is recorded on the ai_run, decision_envelope, and audit trail
    await tx.q(
      "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, version) VALUES ($1, $2, $3, $4, 'PROPOSED', 1)",
      [causeId, tx.tenantId, options.hazardId, statement]
    );
    createdResourceId = causeId;
  }

  return {
    runId,
    status: "ACCEPTED",
    createdResourceId,
    decisionRef: `decision_envelope/${envelope.id}`,
    envelopeId: envelope.id
  };
}

export async function discardAiRun(
  tx: Tx,
  _actor: Actor,
  runId: string
): Promise<{ runId: string; status: "DISCARDED" }> {
  const res = await tx.q(
    // Locked, so a second accept or discard waits and then sees the new status
    "SELECT * FROM ai_run WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    [runId, tx.tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError("NOT_FOUND", "AI run not found.");
  }
  const run = res.rows[0];
  if (run.status !== "PROPOSED" && run.status !== "REJECTED_BY_VALIDATOR") {
    throw new AppError("CONFLICT", `Cannot discard AI run with status ${run.status}.`);
  }

  await tx.q("UPDATE ai_run SET status = 'DISCARDED' WHERE id = $1", [runId]);

  return {
    runId,
    status: "DISCARDED"
  };
}
