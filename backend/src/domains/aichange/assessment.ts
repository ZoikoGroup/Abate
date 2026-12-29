// backend/src/domains/aichange/assessment.ts
// AI Work-Design Risk Assessment staged workflow (Phase 7 / Domain S14)
import crypto from "node:crypto";
import { Tx } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { Actor } from "../../platform/command";
import { getAiChangeProfile } from "./profile";
import {
  AiChangeStage,
  CreateAssessmentInput,
  AdvanceAssessmentInput,
  AiWorkDesignAssessmentView
} from "../../contracts/aichange";

function parseJsonArray(val: any): string[] {
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Stored references plus any new ones in this request. A request can add obligations, never drop them. */
function mergeRefs(stored: any, added?: string[]): string[] {
  return Array.from(new Set([...parseJsonArray(stored), ...(added || [])]));
}

export const NEXT_STAGE: Record<AiChangeStage, AiChangeStage[]> = {
  REGISTERED: ["BASELINE"],
  BASELINE: ["DETECT"],
  DETECT: ["ATTRIBUTE"],
  ATTRIBUTE: ["CONTROL"],
  CONTROL: ["VERIFY"],
  VERIFY: ["PERFORMANCE_REVIEW"],
  PERFORMANCE_REVIEW: ["CLOSED"],
  CLOSED: []
};

/**
 * assertNewReferences: Everything a request adds must exist now, at whatever stage it is added.
 * References are never removed, so a wrong one would hold the assessment open for good.
 * A baseline also has to end by the rollout date, and a control has to answer one of the hazards.
 */
async function assertNewReferences(
  tx: Tx,
  tenantId: string,
  current: any,
  payload?: Partial<AdvanceAssessmentInput>
): Promise<void> {
  const added = (stored: any, sent?: string[]) => (sent || []).filter((id) => !parseJsonArray(stored).includes(id));
  const hazards = mergeRefs(current.hazard_ids, payload?.hazardIds);

  for (const hid of added(current.hazard_ids, payload?.hazardIds)) {
    const hRes = await tx.q(`SELECT id FROM hazard WHERE id = $1 AND tenant_id = $2`, [hid, tenantId]);
    if (!hRes.rowCount) throw new AppError("NOT_FOUND", `Hazard '${hid}' not found.`);
  }

  for (const cid of added(current.control_ids, payload?.controlIds)) {
    const iRes = await tx.q(`SELECT id, hazard_id FROM intervention WHERE id = $1 AND tenant_id = $2`, [cid, tenantId]);
    if (!iRes.rowCount) throw new AppError("NOT_FOUND", `Intervention '${cid}' not found.`);
    if (!hazards.includes(iRes.rows[0].hazard_id)) {
      throw new AppError("CONFLICT", `Intervention '${cid}' does not answer a hazard of this assessment.`);
    }
  }

  const baselines = added(current.baseline_release_ids, payload?.baselineReleaseIds);
  if (!baselines.length) return;
  const profile = await getAiChangeProfile(tx, tenantId, current.profile_id, current.profile_version);
  const rolloutStart = Date.parse(`${profile.rolloutDate}T00:00:00Z`);
  for (const rid of baselines) {
    const rRes = await tx.q(`SELECT id, status FROM privacy_release WHERE id = $1 AND tenant_id = $2`, [rid, tenantId]);
    if (!rRes.rowCount) throw new AppError("NOT_FOUND", `Baseline release '${rid}' not found.`);
    const aRes = await tx.q(`SELECT period_end FROM released_artifact WHERE release_id = $1 AND tenant_id = $2`, [rid, tenantId]);
    // period_end is exclusive: a window ending on the rollout date stops as the rollout begins
    if (!aRes.rowCount || !(new Date(aRes.rows[0].period_end).getTime() <= rolloutStart)) {
      throw new AppError("CONFLICT", `Baseline release '${rid}' must cover a period that ends by the rollout date ${profile.rolloutDate}.`);
    }
  }
}

/**
 * assertStageGuards: Verifies evidentiary prerequisites for stage transitions.
 * Does not mutate assurance state; performs read-only checks.
 */
export async function assertStageGuards(
  tx: Tx,
  tenantId: string,
  current: any,
  to: AiChangeStage,
  payload?: Partial<AdvanceAssessmentInput>
): Promise<void> {
  // Guards always see the stored obligations as well as the new ones: sending an empty or different
  // list must not hide a hazard or control the assessment already carries.
  const mergedBaselines = mergeRefs(current.baseline_release_ids, payload?.baselineReleaseIds);
  const mergedHazards = mergeRefs(current.hazard_ids, payload?.hazardIds);
  const mergedControls = mergeRefs(current.control_ids, payload?.controlIds);

  if (to === "DETECT") {
    // Requires released baseline results before rollout
    if (!mergedBaselines || mergedBaselines.length === 0) {
      throw new AppError("CONFLICT", "Stage 'DETECT' requires at least one released baseline result (baseline_release_ids).");
    }
    // Verify each baseline release is RELEASED
    for (const rid of mergedBaselines) {
      const rRes = await tx.q(
        `SELECT id, status FROM privacy_release WHERE id = $1 AND tenant_id = $2`,
        [rid, tenantId]
      );
      if (!rRes.rowCount || rRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", `Baseline release '${rid}' not found.`);
      }
      if (rRes.rows[0].status !== "RELEASED") {
        throw new AppError("CONFLICT", `Baseline release '${rid}' is '${rRes.rows[0].status}'. Stage 'DETECT' requires active RELEASED baseline evidence.`);
      }
    }
  }

  if (to === "ATTRIBUTE") {
    // Requires candidate hazards surfaced via assurance
    if (!mergedHazards || mergedHazards.length === 0) {
      throw new AppError("CONFLICT", "Stage 'ATTRIBUTE' requires candidate hazards surfaced via assurance (hazard_ids).");
    }
    for (const hid of mergedHazards) {
      const hRes = await tx.q(
        `SELECT id FROM hazard WHERE id = $1 AND tenant_id = $2`,
        [hid, tenantId]
      );
      if (!hRes.rowCount || hRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", `Hazard '${hid}' not found for ATTRIBUTE stage.`);
      }
    }
  }

  if (to === "CONTROL") {
    // Requires accepted organizational cause linked in assurance
    if (!mergedHazards || mergedHazards.length === 0) {
      throw new AppError("CONFLICT", "Stage 'CONTROL' requires referenced hazards.");
    }
    for (const hid of mergedHazards) {
      const cRes = await tx.q(
        `SELECT id, status FROM cause WHERE hazard_id = $1 AND tenant_id = $2`,
        [hid, tenantId]
      );
      if (!cRes.rowCount || cRes.rowCount === 0 || !cRes.rows.some((c: any) => c.status === "REVIEWED_ACCEPTED" || c.status === "ACCEPTED" || (c as any).state === "ACCEPTED")) {
        throw new AppError("CONFLICT", `Hazard '${hid}' must have an accepted organizational cause before advancing to CONTROL.`);
      }
    }
  }

  if (to === "VERIFY") {
    // Requires all referenced controls to be in state IMPLEMENTED or VERIFYING
    if (!mergedControls || mergedControls.length === 0) {
      throw new AppError("CONFLICT", "Stage 'VERIFY' requires approved controls (control_ids).");
    }
    for (const cid of mergedControls) {
      const iRes = await tx.q(
        `SELECT id, state FROM intervention WHERE id = $1 AND tenant_id = $2`,
        [cid, tenantId]
      );
      if (!iRes.rowCount || iRes.rowCount === 0) {
        throw new AppError("NOT_FOUND", `Intervention '${cid}' not found.`);
      }
      const state = iRes.rows[0].state;
      if (!["IMPLEMENTED", "VERIFYING", "CLOSED"].includes(state)) {
        throw new AppError(
          "CONFLICT",
          `Intervention '${cid}' is in state '${state}'. Stage 'VERIFY' requires all controls to be IMPLEMENTED or VERIFYING.`
        );
      }
    }
  }

  if (to === "PERFORMANCE_REVIEW") {
    // Every linked control needs a concluded Plane A verification. Free-text verification_refs are
    // kept as notes but are not evidence: they cannot stand in for a reviewer's conclusion.
    if (mergedControls.length === 0) {
      throw new AppError("CONFLICT", "Stage 'PERFORMANCE_REVIEW' requires linked controls with a concluded verification.");
    }
    for (const cid of mergedControls) {
      const evRes = await tx.q(
        `SELECT id, outcome FROM evaluation WHERE intervention_id = $1 AND tenant_id = $2`,
        [cid, tenantId]
      );
      if (!evRes.rowCount || !evRes.rows.some((e: any) => Boolean(e.outcome))) {
        throw new AppError("CONFLICT", `Stage 'PERFORMANCE_REVIEW' requires a concluded verification for control '${cid}'.`);
      }
    }
  }

  if (to === "CLOSED") {
    // Playbook mandate: Cannot close assessment while assurance obligations remain open!
    await assertNoOpenAssuranceObligations(tx, tenantId, mergedHazards, mergedControls);
  }
}

/**
 * assertNoOpenAssuranceObligations: Ensures no hazard or control remains open/unresolved.
 */
export async function assertNoOpenAssuranceObligations(
  tx: Tx,
  tenantId: string,
  hazardIds: string[],
  controlIds: string[]
): Promise<void> {
  for (const hid of hazardIds) {
    const hRes = await tx.q(
      `SELECT id, disposition FROM hazard WHERE id = $1 AND tenant_id = $2`,
      [hid, tenantId]
    );
    if (!hRes.rowCount || hRes.rowCount === 0) {
      throw new AppError("NOT_FOUND", `Hazard '${hid}' not found.`);
    }
    const disp = hRes.rows[0].disposition;
    if (disp !== "CONTROLLED" && disp !== "VERIFIED_CLOSURE") {
      throw new AppError(
        "CONFLICT",
        `Cannot close AI change assessment while assurance obligations remain open. Hazard '${hid}' is '${disp}'. Must be CONTROLLED or VERIFIED_CLOSURE.`
      );
    }
  }

  for (const cid of controlIds) {
    const cRes = await tx.q(
      `SELECT id, state FROM intervention WHERE id = $1 AND tenant_id = $2`,
      [cid, tenantId]
    );
    if (!cRes.rowCount || cRes.rowCount === 0) {
      throw new AppError("NOT_FOUND", `Intervention '${cid}' not found.`);
    }
    const state = cRes.rows[0].state;
    if (state !== "CLOSED") {
      throw new AppError(
        "CONFLICT",
        `Cannot close AI change assessment while assurance obligations remain open. Intervention '${cid}' is '${state}'. Must be CLOSED.`
      );
    }
  }
}

/**
 * createAssessment: Creates an initial assessment in stage 'REGISTERED'.
 */
export async function createAssessment(
  tx: Tx,
  actor: Actor,
  input: CreateAssessmentInput
): Promise<AiWorkDesignAssessmentView> {
  // Validate profile exists
  await getAiChangeProfile(tx, actor.tenantId, input.profileId, input.profileVersion);

  const id = crypto.randomUUID();
  const stage = "REGISTERED";
  const version = 1;

  await tx.q(
    `INSERT INTO ai_workdesign_assessment (
      id, tenant_id, profile_id, profile_version, stage,
      hazard_ids, control_ids, baseline_release_ids, verification_refs, version
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      actor.tenantId,
      input.profileId,
      input.profileVersion,
      stage,
      JSON.stringify([]),
      JSON.stringify([]),
      JSON.stringify([]),
      JSON.stringify([]),
      version
    ]
  );

  return await getAssessment(tx, actor.tenantId, id);
}

/**
 * advanceAssessment: Advances stage with If-Match check and stage guards.
 */
export async function advanceAssessment(
  tx: Tx,
  actor: Actor,
  id: string,
  to: AiChangeStage,
  ifMatch: number,
  payload?: Partial<AdvanceAssessmentInput>
): Promise<AiWorkDesignAssessmentView> {
  // Lock the row so two concurrent advances cannot both pass the version check and both write.
  const res = await tx.q(
    `SELECT * FROM ai_workdesign_assessment WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [id, actor.tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError("NOT_FOUND", `Assessment '${id}' not found.`);
  }

  const current = res.rows[0];

  // If-Match optimistic concurrency check
  if (current.version !== ifMatch) {
    throw new AppError("CONFLICT", `Version mismatch on assessment '${id}'. Expected version ${ifMatch}, got ${current.version}.`);
  }

  // State machine transition validation
  const allowedNext = NEXT_STAGE[current.stage as AiChangeStage] || [];
  if (!allowedNext.includes(to)) {
    throw new AppError(
      "CONFLICT",
      `Invalid stage transition from '${current.stage}' to '${to}'. Allowed transitions: ${allowedNext.join(", ") || "none"}.`
    );
  }

  // Evaluate new references, then stage guards
  await assertNewReferences(tx, actor.tenantId, current, payload);
  await assertStageGuards(tx, actor.tenantId, current, to, payload);

  // Merge updated lists
  const newHazards = mergeRefs(current.hazard_ids, payload?.hazardIds);
  const newControls = mergeRefs(current.control_ids, payload?.controlIds);
  const newBaselines = mergeRefs(current.baseline_release_ids, payload?.baselineReleaseIds);
  const newVerifications = mergeRefs(current.verification_refs, payload?.verificationRefs);

  const nextVersion = current.version + 1;

  await tx.q(
    `UPDATE ai_workdesign_assessment
     SET stage = $1, hazard_ids = $2, control_ids = $3, baseline_release_ids = $4, verification_refs = $5, version = $6
     WHERE id = $7 AND tenant_id = $8`,
    [
      to,
      JSON.stringify(newHazards),
      JSON.stringify(newControls),
      JSON.stringify(newBaselines),
      JSON.stringify(newVerifications),
      nextVersion,
      id,
      actor.tenantId
    ]
  );

  return await getAssessment(tx, actor.tenantId, id);
}

/**
 * getAssessment: Fetches assessment and builds view with profile, assurance summary, and performance summary.
 */
export async function getAssessment(
  tx: Tx,
  tenantId: string,
  id: string
): Promise<AiWorkDesignAssessmentView> {
  const res = await tx.q(
    `SELECT * FROM ai_workdesign_assessment WHERE id = $1 AND tenant_id = $2`,
    [id, tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError("NOT_FOUND", `Assessment '${id}' not found.`);
  }

  const r = res.rows[0];
  const hazardIds = parseJsonArray(r.hazard_ids);
  const controlIds = parseJsonArray(r.control_ids);
  const baselineReleaseIds = parseJsonArray(r.baseline_release_ids);
  const verificationRefs = parseJsonArray(r.verification_refs);

  // Read profile
  let profile;
  try {
    profile = await getAiChangeProfile(tx, tenantId, r.profile_id, r.profile_version);
  } catch { }

  // Assurance Summary
  let openHazardsCount = 0;
  for (const hid of hazardIds) {
    const hRes = await tx.q(`SELECT disposition FROM hazard WHERE id = $1 AND tenant_id = $2`, [hid, tenantId]);
    if (hRes.rowCount && hRes.rowCount > 0) {
      const disp = hRes.rows[0].disposition;
      if (disp === "OPEN" || disp === "DEFERRED") openHazardsCount++;
    }
  }

  let pendingControlsCount = 0;
  let verifiedControlsCount = 0;
  for (const cid of controlIds) {
    const cRes = await tx.q(`SELECT state FROM intervention WHERE id = $1 AND tenant_id = $2`, [cid, tenantId]);
    if (cRes.rowCount && cRes.rowCount > 0) {
      const state = cRes.rows[0].state;
      // Only a closed control has a concluded verification; anything else live is still owed
      if (state === "CLOSED") verifiedControlsCount++;
      else if (state !== "CANCELLED" && state !== "SUPERSEDED") pendingControlsCount++;
    }
  }

  // Performance Summary: only Plane B evaluations of this assessment's own controls, not every
  // evaluation the tenant has recorded.
  const evRes = await tx.q(
    `SELECT * FROM outcome_evaluation WHERE tenant_id = $1 ORDER BY created_at DESC`,
    [tenantId]
  );
  const linkedControls = new Set(controlIds);
  const linkedEvaluations = evRes.rows.filter((row: any) => row.intervention_id && linkedControls.has(row.intervention_id));
  const permittedClaims: string[] = [];
  for (const row of linkedEvaluations) {
    const claims = Array.isArray(row.permitted_claims) ? row.permitted_claims : JSON.parse(row.permitted_claims || "[]");
    permittedClaims.push(...claims);
  }

  return {
    id: r.id,
    tenantId: r.tenant_id,
    profileId: r.profile_id,
    profileVersion: r.profile_version,
    stage: r.stage,
    hazardIds,
    controlIds,
    baselineReleaseIds,
    verificationRefs,
    version: r.version,
    profile,
    assuranceSummary: {
      openHazardsCount,
      pendingControlsCount,
      verifiedControlsCount
    },
    performanceSummary: {
      evaluationsCount: linkedEvaluations.length,
      permittedClaims: Array.from(new Set(permittedClaims))
    }
  };
}

/**
 * listAssessments: Lists all assessments for tenant.
 */
export async function listAssessments(
  tx: Tx,
  tenantId: string
): Promise<AiWorkDesignAssessmentView[]> {
  const res = await tx.q(
    `SELECT id FROM ai_workdesign_assessment WHERE tenant_id = $1 ORDER BY version DESC`,
    [tenantId]
  );
  const items: AiWorkDesignAssessmentView[] = [];
  for (const row of res.rows) {
    items.push(await getAssessment(tx, tenantId, row.id));
  }
  return items;
}
