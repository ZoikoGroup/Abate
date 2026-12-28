// backend/src/domains/performance/definitions.ts
// Outcome definitions management (Plane B: Work-Design Outcomes)
import crypto from "node:crypto";
import { Tx } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { canonicalJson } from "../../platform/canonical";
import {
  CreateOutcomeDefinitionInput,
  OutcomeDefinitionView,
  OutcomeFamily
} from "../../contracts/outcomes";

export const PROTOTYPE_OUTCOME_DEFINITIONS: Array<{
  outcomeId: string;
  version: number;
  outcomeClass: "PERFORMANCE_OUTCOME";
  family: OutcomeFamily;
  purpose: string;
  prohibitedInterpretation: string;
  unit: string;
  definition: Record<string, any>;
  qualityRules: Record<string, any>;
  privacyClass: string;
}> = [
  {
    outcomeId: "WORKLOAD_SUSTAINABILITY",
    version: 1,
    outcomeClass: "PERFORMANCE_OUTCOME",
    family: "WORKLOAD_SUSTAINABILITY",
    purpose: "Is demand within sustainable limits over time across approved intervals and deadlines?",
    prohibitedInterpretation: "Cohort work condition, NOT an individual capacity score or productivity quota.",
    unit: "ratio",
    definition: {
      formula: "sustainable_interval_hours / total_demand_hours",
      sourceCoverage: ["time_intervals", "work_item_deadlines"]
    },
    qualityRules: { minCoverage: 0.8, missing: "INSUFFICIENT_DATA" },
    privacyClass: "B"
  },
  {
    outcomeId: "ROLE_CLARITY",
    version: 1,
    outcomeClass: "PERFORMANCE_OUTCOME",
    family: "ROLE_CLARITY",
    purpose: "Do people have clear decision rights and expectations within the work system?",
    prohibitedInterpretation: "Perception at cohort level; NOT sentiment mining of communications.",
    unit: "score_5pt",
    definition: {
      formula: "cohort_avg(structured_consultation_clarity)",
      sourceCoverage: ["consented_work_condition_surveys"]
    },
    qualityRules: { minResponses: 10, missing: "INSUFFICIENT_DATA" },
    privacyClass: "B"
  },
  {
    outcomeId: "FRAGMENTATION_INDEX",
    version: 1,
    outcomeClass: "PERFORMANCE_OUTCOME",
    family: "FRAGMENTATION",
    purpose: "How split is work across tasks and handoffs?",
    prohibitedInterpretation: "Describes process structure, NOT personal productivity or multi-tasking skill.",
    unit: "handoffs_per_task",
    definition: {
      formula: "total_handoffs / completed_work_items",
      sourceCoverage: ["work_item_handoff_metadata"]
    },
    qualityRules: { minItems: 20, missing: "INSUFFICIENT_DATA" },
    privacyClass: "B"
  },
  {
    outcomeId: "AI_REWORK_RATE",
    version: 1,
    outcomeClass: "PERFORMANCE_OUTCOME",
    family: "HUMAN_AI_WORK_QUALITY",
    purpose: "Cohort-level rate of AI-assisted tasks that required rework or exception handling.",
    prohibitedInterpretation: "Not a measure of any individual's performance, skill or employability. Never copied prompt or response content.",
    unit: "percent",
    definition: {
      numerator: "count(ai_assisted_tasks WHERE rework_flag = true)",
      denominator: "count(ai_assisted_tasks)",
      allowedDimensions: ["team", "unit"],
      releaseClass: "B"
    },
    qualityRules: { minCoverage: "per definition owner", missing: "INSUFFICIENT_DATA" },
    privacyClass: "B"
  }
];

/**
 * calculateDefinitionHash: Cryptographic SHA-256 of canonical definition JSON.
 */
export function calculateDefinitionHash(def: Record<string, any>): string {
  return crypto.createHash("sha256").update(canonicalJson(def)).digest("hex");
}

/**
 * createOutcomeDefinition: Creates a new outcome definition in DRAFT status.
 */
export async function createOutcomeDefinition(
  tx: Tx,
  input: CreateOutcomeDefinitionInput
): Promise<OutcomeDefinitionView> {
  // The shipped identifiers are a read-only shared vocabulary. A tenant cannot shadow one with
  // a local definition, otherwise selecting/evaluating an outcome would become ambiguous.
  const prototype = await tx.q(
    `SELECT id FROM outcome_definition
     WHERE outcome_id = $1 AND is_prototype = true AND tenant_id IS NULL
     LIMIT 1`,
    [input.outcomeId]
  );
  if (prototype.rowCount) {
    throw new AppError("CONFLICT", `Outcome definition '${input.outcomeId}' is a shared read-only prototype.`);
  }

  // Each tenant owns one row per (outcomeId, version): report a duplicate as CONFLICT, not as a raw
  // unique-index failure (which would surface as a generic 500).
  const existing = await tx.q(
    `SELECT id FROM outcome_definition
     WHERE outcome_id = $1 AND version = $2 AND tenant_id = $3
     LIMIT 1`,
    [input.outcomeId, input.version, tx.tenantId]
  );
  if (existing.rowCount) {
    throw new AppError("CONFLICT", `Outcome definition '${input.outcomeId}' v${input.version} already exists for this company.`);
  }

  const id = crypto.randomUUID();
  const hash = calculateDefinitionHash(input.definition);
  const status = "DRAFT";

  try {
    await tx.q(
      `INSERT INTO outcome_definition (
        id, tenant_id, outcome_id, version, outcome_class, family, purpose,
        prohibited_interpretation, unit, definition, quality_rules,
        privacy_class, status, definition_hash
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        tx.tenantId,
        input.outcomeId,
        input.version,
        input.outcomeClass,
        input.family,
        input.purpose,
        input.prohibitedInterpretation,
        input.unit,
        input.definition,
        input.qualityRules,
        input.privacyClass,
        status,
        hash
      ]
    );
  } catch (err: any) {
    // A concurrent create of the same key can pass the check above; the unique index still decides.
    if (err?.code === "23505") {
      throw new AppError("CONFLICT", `Outcome definition '${input.outcomeId}' v${input.version} already exists for this company.`);
    }
    throw err;
  }

  return {
    id,
    tenantId: tx.tenantId,
    isPrototype: false,
    outcomeId: input.outcomeId,
    version: input.version,
    outcomeClass: input.outcomeClass,
    family: input.family,
    purpose: input.purpose,
    prohibitedInterpretation: input.prohibitedInterpretation,
    unit: input.unit,
    definition: input.definition,
    qualityRules: input.qualityRules,
    privacyClass: input.privacyClass,
    status,
    definitionHash: hash
  };
}

/**
 * approveOutcomeDefinition: Marks a definition as APPROVED.
 * After approval, outcome_class is immutable.
 */
export async function approveOutcomeDefinition(
  tx: Tx,
  outcomeId: string,
  version = 1
): Promise<OutcomeDefinitionView> {
  const res = await tx.q(
    `SELECT * FROM outcome_definition
     WHERE outcome_id = $1 AND version = $2 AND tenant_id = $3 AND is_prototype = false
     FOR UPDATE`,
    [outcomeId, version, tx.tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    const prototype = await tx.q(
      `SELECT id FROM outcome_definition
       WHERE outcome_id = $1 AND version = $2 AND tenant_id IS NULL AND is_prototype = true`,
      [outcomeId, version]
    );
    if (prototype.rowCount) {
      throw new AppError("FORBIDDEN", `Outcome definition '${outcomeId}' v${version} is a shared read-only prototype.`);
    }
    throw new AppError("NOT_FOUND", `Outcome definition '${outcomeId}' v${version} not found.`);
  }
  // Only a DRAFT is approvable: re-approving an APPROVED row is a no-op claim, and a RETIRED
  // definition must never come back into use through the approve route.
  if (res.rows[0].status !== "DRAFT") {
    throw new AppError("CONFLICT", `Outcome definition '${outcomeId}' v${version} is '${res.rows[0].status}'. Only a DRAFT definition can be approved.`);
  }

  await tx.q(
    `UPDATE outcome_definition
     SET status = 'APPROVED'
     WHERE outcome_id = $1 AND version = $2 AND tenant_id = $3 AND is_prototype = false`,
    [outcomeId, version, tx.tenantId]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    tenantId: row.tenant_id,
    isPrototype: Boolean(row.is_prototype),
    outcomeId: row.outcome_id,
    version: row.version,
    outcomeClass: row.outcome_class,
    family: row.family,
    purpose: row.purpose,
    prohibitedInterpretation: row.prohibited_interpretation,
    unit: row.unit,
    definition: row.definition,
    qualityRules: row.quality_rules,
    privacyClass: row.privacy_class,
    status: "APPROVED",
    definitionHash: row.definition_hash
  };
}

/**
 * getOutcomeDefinition: Fetches outcome definition by id and version.
 */
export async function getOutcomeDefinition(
  tx: Tx,
  outcomeId: string,
  version = 1
): Promise<OutcomeDefinitionView> {
  const res = await tx.q(
    `SELECT * FROM outcome_definition
     WHERE outcome_id = $1
       AND version = $2
       AND ((tenant_id = $3 AND is_prototype = false) OR (tenant_id IS NULL AND is_prototype = true))
     ORDER BY tenant_id NULLS LAST
     LIMIT 1`,
    [outcomeId, version, tx.tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError("NOT_FOUND", `Outcome definition '${outcomeId}' v${version} not found.`);
  }
  const row = res.rows[0];
  return {
    id: row.id,
    tenantId: row.tenant_id,
    isPrototype: Boolean(row.is_prototype),
    outcomeId: row.outcome_id,
    version: row.version,
    outcomeClass: row.outcome_class,
    family: row.family,
    purpose: row.purpose,
    prohibitedInterpretation: row.prohibited_interpretation,
    unit: row.unit,
    definition: row.definition,
    qualityRules: row.quality_rules,
    privacyClass: row.privacy_class,
    status: row.status,
    definitionHash: row.definition_hash
  };
}

/**
 * listOutcomeDefinitions: Lists all outcome definitions.
 */
export async function listOutcomeDefinitions(
  tx: Tx
): Promise<OutcomeDefinitionView[]> {
  const res = await tx.q(
    `SELECT * FROM outcome_definition
     WHERE (tenant_id = $1 AND is_prototype = false) OR (tenant_id IS NULL AND is_prototype = true)
     ORDER BY outcome_id ASC, version DESC`,
    [tx.tenantId]
  );
  return res.rows.map((row: any) => ({
    id: row.id,
    tenantId: row.tenant_id,
    isPrototype: Boolean(row.is_prototype),
    outcomeId: row.outcome_id,
    version: row.version,
    outcomeClass: row.outcome_class,
    family: row.family,
    purpose: row.purpose,
    prohibitedInterpretation: row.prohibited_interpretation,
    unit: row.unit,
    definition: row.definition,
    qualityRules: row.quality_rules,
    privacyClass: row.privacy_class,
    status: row.status,
    definitionHash: row.definition_hash
  }));
}
