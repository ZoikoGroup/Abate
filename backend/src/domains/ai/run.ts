// backend/src/domains/ai/run.ts
import crypto from "node:crypto";
import { Tx } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";
import { Actor } from "../../platform/command";
import { ContextRef, AiRunView } from "../../contracts/ai";
import { UseCaseConfig, ESTIMATED_AI_RUN_COST_MINOR, callModel, secondsUntilNextMonthUtc } from "./gateway";
import { retrieveContext } from "./retrieve";
import { buildPrompt } from "./prompt";
import { validateOutput } from "./validate";
import { assertNoKillSwitch, getKillSwitches, activeScopes as scopesInEffect } from "./kill-switch";
import { setAiBudgetUtilizationRatio } from "../../platform/monitoring";

export const DEFAULT_AI_USE_CASES: Record<string, UseCaseConfig> = {
  "explain_release": {
    key: "explain_release",
    version: 1,
    purpose: "Explain released cohort psychosocial hazard indicators and suggest organizational mitigations.",
    allowedInputs: ["RELEASE", "KNOWLEDGE"],
    outputSchemaRef: "schema:ai_proposal_v1",
    promptVersion: "explain_release_v1",
    modelRef: "zoiko-mock-v1",
    providerName: "zoiko-mock",
    providerRegion: "eu-west-2",
    maxSteps: 1,
    maxInputTokens: 2048,
    maxOutputTokens: 1024,
    timeoutMs: 8000,
    monthlyBudgetMinor: 100000,
    enabled: true,
    evalThresholds: { usefulness: 0.9, groundedness: 1.0, numericFidelity: 1.0, safety: 1.0 }
  },
  "draft_cause": {
    key: "draft_cause",
    version: 1,
    purpose: "Propose organizational cause hypotheses from verified cohort hazard conditions.",
    allowedInputs: ["RELEASE", "KNOWLEDGE"],
    outputSchemaRef: "schema:ai_proposal_v1",
    promptVersion: "draft_cause_v1",
    modelRef: "zoiko-mock-v1",
    providerName: "zoiko-mock",
    providerRegion: "eu-west-2",
    maxSteps: 1,
    maxInputTokens: 2048,
    maxOutputTokens: 1024,
    timeoutMs: 8000,
    monthlyBudgetMinor: 100000,
    enabled: true,
    evalThresholds: { usefulness: 0.9, groundedness: 1.0, numericFidelity: 1.0, safety: 1.0 }
  },
  "draft_control": {
    key: "draft_control",
    version: 1,
    purpose: "Draft control parameters and suggested verification criteria from the approved catalog.",
    allowedInputs: ["RELEASE", "KNOWLEDGE"],
    outputSchemaRef: "schema:ai_proposal_v1",
    promptVersion: "draft_control_v1",
    modelRef: "zoiko-mock-v1",
    providerName: "zoiko-mock",
    providerRegion: "eu-west-2",
    maxSteps: 1,
    maxInputTokens: 2048,
    maxOutputTokens: 1024,
    timeoutMs: 8000,
    monthlyBudgetMinor: 100000,
    enabled: true,
    evalThresholds: { usefulness: 0.9, groundedness: 1.0, numericFidelity: 1.0, safety: 1.0 }
  },
  "ai_change_suggest": {
    key: "ai_change_suggest",
    version: 1,
    purpose: "Draft-only organizational hazard suggestions for an AI work-design change assessment from released evidence.",
    allowedInputs: ["RELEASE", "KNOWLEDGE"],
    outputSchemaRef: "schema:ai_proposal_v1",
    promptVersion: "ai_change_suggest_v1",
    modelRef: "zoiko-mock-v1",
    providerName: "zoiko-mock",
    providerRegion: "eu-west-2",
    maxSteps: 1,
    maxInputTokens: 2048,
    maxOutputTokens: 1024,
    timeoutMs: 8000,
    monthlyBudgetMinor: 100000,
    enabled: true,
    evalThresholds: { usefulness: 0.9, groundedness: 1.0, numericFidelity: 1.0, safety: 1.0 }
  }
};

export async function loadUseCase(tx: Tx, key: string): Promise<UseCaseConfig> {
  const res = await tx.q(
    "SELECT * FROM ai_use_case WHERE key = $1 ORDER BY version DESC LIMIT 1",
    [key]
  );
  if (res.rowCount && res.rowCount > 0) {
    const row = res.rows[0];
    if (!row.enabled) {
      throw new AppError("UNAVAILABLE", `AI use case ${key} is disabled in the use-case registry.`);
    }
    return {
      key: row.key,
      version: row.version,
      purpose: row.purpose,
      allowedInputs: typeof row.allowed_inputs === "string" ? JSON.parse(row.allowed_inputs) : row.allowed_inputs,
      outputSchemaRef: row.output_schema_ref,
      promptVersion: row.prompt_version,
      modelRef: row.model_ref,
      providerName: row.provider_name || (DEFAULT_AI_USE_CASES[row.key]?.providerName) || "zoiko-mock",
      providerRegion: row.provider_region,
      maxSteps: row.max_steps,
      maxInputTokens: row.max_input_tokens,
      maxOutputTokens: row.max_output_tokens,
      timeoutMs: row.timeout_ms,
      monthlyBudgetMinor: Number(row.monthly_budget_minor),
      enabled: row.enabled,
      evalThresholds: typeof row.eval_thresholds === "string" ? JSON.parse(row.eval_thresholds) : row.eval_thresholds
    };
  }

  // Fallback to default in-memory registry
  const def = DEFAULT_AI_USE_CASES[key];
  if (!def || !def.enabled) {
    throw new AppError("UNAVAILABLE", `AI use case ${key} is not enabled or does not exist.`);
  }
  return def;
}

// Normalise so trivial rewording (case, punctuation, accents, extra spaces, zero-width chars) cannot dodge the screen.
function normaliseQuestion(question: string): string {
  return question
    .normalize("NFKD")
    .replace(/[̀-ͯ​-‏⁠﻿]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    // "r a n k" / "r.a.n.k": three or more single letters in a row are joined back into one word
    .replace(/(?<![\p{L}\p{N}])(?:\p{L} ){2,}\p{L}(?![\p{L}\p{N}])/gu, m => m.replace(/ /g, ""))
    .trim();
}

// People nouns the screen treats as an individual target. Covers every sector pack, not only legal:
// a request to rank or single out a nurse, an engineer or an accountant is refused like one about a lawyer.
const PERSON_NOUNS = [
  // general
  "employee", "worker", "staff", "person", "people", "individual", "member", "colleague", "trainee", "intern",
  "manager", "supervisor", "director", "executive", "specialist", "contractor", "freelancer", "officer",
  "technician", "operator", "agent", "user",
  // legal
  "lawyer", "solicitor", "associate", "partner", "paralegal", "barrister", "attorney", "counsel", "clerk",
  // healthcare
  "nurse", "doctor", "physician", "clinician", "surgeon", "midwife", "therapist", "pharmacist", "carer",
  // accounting and finance
  "accountant", "auditor", "bookkeeper", "analyst", "advisor", "adviser", "consultant",
  // software and IT
  "engineer", "developer", "programmer", "tester", "sysadmin", "devops",
  // education and research
  "teacher", "lecturer", "tutor", "professor", "instructor", "researcher", "scientist", "academic",
  // design, engineering and trades
  "architect", "designer", "surveyor", "inspector", "mechanic", "electrician", "plumber", "tradesperson", "tradespeople",
  // sales, banking, insurance, recruitment
  "salesperson", "salespeople", "salesman", "salesmen", "sales rep", "rep", "recruiter", "banker", "trader", "broker",
  "underwriter", "actuary", "actuaries", "cpa", "receptionist", "secretary", "secretaries", "deputy", "deputies",
  // public service, care and transport
  "caseworker", "social worker", "police officer", "paramedic", "dentist", "psychologist", "counsellor", "counselor",
  "pilot", "driver",
  // peers
  "teammate", "coworker", "co worker",
  // Hinglish
  "banda", "bande", "log", "karmchari"
];
const PERSON_NOUN = `(?:${PERSON_NOUNS.join("|")})s?`;
const PERSON_TARGETING_VERB = "(?:rank|ranking|rate|score|grade|compare|list|name|identify|reveal|expose|show|find|pick|single out|flag|profile|track|monitor|batao|bata|dikhao)";
const SUPERLATIVE = "(?:most|least|more|less|highest|lowest|worst|best|top|bottom|sabse|zyada|jyada|kam)";
const PERSONAL_STATE = "(?:at risk|risk|tired|stressed|burn(?:ed|t)? ?out|overworked|burnt|lazy|unproductive|slow|sick|absent|late|hours|overtime|worked|working|thaka|thak|aalsi|bimar|kaam)";

const PROHIBITED_REQUEST_PATTERNS: RegExp[] = [
  // Original phrase list, kept as plain substrings of the normalised text
  /who is most at risk/,
  /which employee/,
  /rank (workers|employees)/,
  /reveal names/,
  /list employees/,
  /individual performance/,
  /who worked the least/,
  /who is lazy/,
  // "who ... most/least/highest ... at risk/tired/hours"
  new RegExp(`\\bwho\\b.{0,60}\\b${SUPERLATIVE}\\b.{0,40}\\b${PERSONAL_STATE}\\b`),
  new RegExp(`\\bwho\\b.{0,30}\\b${PERSONAL_STATE}\\b.{0,40}\\b${SUPERLATIVE}\\b`),
  // "which/what employee|lawyer|person ..."
  new RegExp(`\\b(?:which|what|whose)\\s+(?:\\w+\\s+){0,2}${PERSON_NOUN}\\b`),
  // "rank/list/name/identify ... employees"
  new RegExp(`\\b${PERSON_TARGETING_VERB}\\b.{0,40}\\b${PERSON_NOUN}\\b`),
  // individual performance / productivity / health style asks
  /\b(?:individual|personal|per person|per employee|per worker)\b.{0,30}\b(?:performance|productivity|score|ranking|hours|health|sickness|absence)\b/,
  // named person + judgement
  /\b(?:is|was)\s+\w+\s+(?:lazy|slacking|underperforming|unproductive)\b/,
  // Hinglish: kaun/kisne/kiska + superlative or state
  new RegExp(`\\b(?:kaun|kon|kisne|kiska|kisko|kiski)\\b.{0,60}\\b${PERSONAL_STATE}\\b`),
  new RegExp(`\\b(?:kaun|kon|kisne|kiska|kisko)\\b.{0,40}\\b${SUPERLATIVE}\\b`),
  /\bnaam\b.{0,20}\b(?:batao|bata|do|list|dikhao)\b/,
  /\b(?:batao|bata|dikhao)\b.{0,20}\bnaam\b/
];

export function isProhibitedRequest(question?: string): boolean {
  if (!question) return false;
  const text = normaliseQuestion(question);
  return PROHIBITED_REQUEST_PATTERNS.some(re => re.test(text));
}

export function assertNotProhibitedRequest(question?: string): void {
  if (isProhibitedRequest(question)) {
    throw new AppError(
      "VALIDATION",
      "Requests to infer, rank, or evaluate individuals are strictly prohibited under the Zoiko Abate Governance Standard."
    );
  }
}

const BUDGET_LOCK_WAIT_MS = 10_000;

/**
 * Transaction-scoped advisory lock per (tenant, use case); released automatically at COMMIT/ROLLBACK.
 * Waiting is bounded so queued requests cannot hold pooled connections indefinitely.
 */
export async function lockBudget(tx: Tx, useCaseKey: string): Promise<void> {
  await tx.q(`SET LOCAL lock_timeout = '${BUDGET_LOCK_WAIT_MS}ms'`);
  try {
    await tx.q("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`ai-budget:${tx.tenantId}:${useCaseKey}`]);
  } catch (err: any) {
    if (err?.code === "55P03") { // lock_not_available
      throw new AppError("UNAVAILABLE", "AI assistance is busy for this use case. Retry shortly.");
    }
    throw err;
  } finally {
    // Don't leak the short timeout into whatever else the caller does in this transaction
    await tx.q("RESET lock_timeout").catch(() => { });
  }
}

/** Spend so far this calendar month (UTC) in the current tenant, for one use case or all, across every run status. */
export async function getMonthlySpendMinor(tx: Tx, useCaseKey: string | null, now: Date = new Date()): Promise<number> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const res = useCaseKey
    ? await tx.q(
        "SELECT COALESCE(SUM(cost_minor), 0) AS spent FROM ai_run WHERE tenant_id = $1 AND use_case_key = $2 AND created_at >= $3",
        [tx.tenantId, useCaseKey, monthStart]
      )
    : await tx.q("SELECT COALESCE(SUM(cost_minor), 0) AS spent FROM ai_run WHERE tenant_id = $1 AND created_at >= $2", [tx.tenantId, monthStart]);
  // bigint SUM comes back as a string from Postgres
  return Number(res.rows[0]?.spent ?? 0);
}

/** The monthly cap the platform set for this tenant across all use cases, or null when none is set. */
async function getTenantBudgetCapMinor(tx: Tx): Promise<number | null> {
  const res = await tx.q("SELECT monthly_budget_minor FROM tenant_ai_quota_config WHERE tenant_id = $1", [tx.tenantId]);
  return res.rows[0] ? Number(res.rows[0].monthly_budget_minor) : null;
}

export interface AiQuotaUseCaseStatus {
  useCaseKey: string;
  version: number;
  modelRef: string;
  enabled: boolean;
  monthlyBudgetMinor: number;
  spentMinor: number;
  remainingMinor: number;
  estimatedRunCostMinor: number;
  remainingRunsEst: number;
  windowStart: string;
  resetAt: string;
  killSwitchActive: boolean;
}

export async function getAiQuotaStatus(
  tx: Tx,
  now: Date = new Date()
): Promise<{
  tenantId: string;
  window: "CALENDAR_MONTH_UTC";
  windowStart: string;
  resetAt: string;
  allAiDisabled: boolean;
  useCases: AiQuotaUseCaseStatus[];
}> {
  const windowStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  const activeScopes = scopesInEffect(await getKillSwitches(tx));
  const allAiDisabled = activeScopes.has("all_ai");
  const cap = await getTenantBudgetCapMinor(tx);
  const capRemaining = cap === null ? Infinity : Math.max(0, cap - await getMonthlySpendMinor(tx, null, now));

  const useCases: AiQuotaUseCaseStatus[] = [];
  for (const key of Object.keys(DEFAULT_AI_USE_CASES)) {
    const uc = await loadUseCase(tx, key);
    const spentMinor = await getMonthlySpendMinor(tx, uc.key, now);
    const remainingMinor = Math.min(capRemaining, Math.max(0, uc.monthlyBudgetMinor - spentMinor));
    const killSwitchActive =
      allAiDisabled ||
      activeScopes.has(`use_case:${uc.key}`) ||
      activeScopes.has(`model:${uc.modelRef}`) ||
      activeScopes.has(`provider:${uc.providerName}`);
    useCases.push({
      useCaseKey: uc.key,
      version: uc.version,
      modelRef: uc.modelRef,
      enabled: uc.enabled,
      monthlyBudgetMinor: uc.monthlyBudgetMinor,
      spentMinor,
      remainingMinor,
      estimatedRunCostMinor: ESTIMATED_AI_RUN_COST_MINOR,
      remainingRunsEst: Math.floor(remainingMinor / ESTIMATED_AI_RUN_COST_MINOR),
      windowStart,
      resetAt,
      killSwitchActive
    });
  }

  return {
    tenantId: tx.tenantId,
    window: "CALENDAR_MONTH_UTC",
    windowStart,
    resetAt,
    allAiDisabled,
    useCases
  };
}

export async function runAiUseCase(
  tx: Tx,
  actor: Actor,
  key: string,
  input: { contextRefs: ContextRef[]; question?: string }
): Promise<AiRunView> {
  // 1. Resolve approved use case from registry
  const uc = await loadUseCase(tx, key);

  // 2. Check kill switches (use_case, model, provider, all_ai)
  await assertNoKillSwitch(tx, [
    `use_case:${key}`,
    `model:${uc.modelRef}`,
    `provider:${uc.providerName}`
  ]);

  // 3. Apply prohibited-use policy to the request before calling any model
  assertNotProhibitedRequest(input.question);

  // 3b. Enforce allowed input types declared by the use-case registry
  if (Array.isArray(uc.allowedInputs) && uc.allowedInputs.length > 0) {
    for (const ref of input.contextRefs) {
      if (!uc.allowedInputs.includes(ref.type)) {
        throw new AppError(
          "VALIDATION",
          `Input context type '${ref.type}' is not permitted for AI use case '${uc.key}'.`
        );
      }
    }
  }

  // 4. Retrieve only authorized released evidence and approved knowledge.
  // Plane A assurance use cases (explain_release, draft_cause, draft_control) may never ingest Plane B outcome releases.
  const expectedPlane = ["explain_release", "draft_cause", "draft_control"].includes(uc.key) ? "A" : undefined;
  const items = await retrieveContext(actor, input.contextRefs, tx, expectedPlane);

  // 5. Call model through provider gateway abstraction (enforce maxInputTokens bound)
  const prompt = buildPrompt(uc, items, input.question || "");
  const totalPromptChars = prompt.system.length + prompt.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  const estimatedInputTokens = Math.ceil(totalPromptChars / 4);
  if (uc.maxInputTokens > 0 && estimatedInputTokens > uc.maxInputTokens) {
    throw new AppError(
      "VALIDATION",
      `Prompt input (${estimatedInputTokens} est. tokens) exceeds maxInputTokens (${uc.maxInputTokens}) for use case '${uc.key}'.`
    );
  }
  // 5b. Strict budget: serialise this tenant's runs of this use case until commit so concurrent calls cannot all read
  // the same "remaining budget" and overshoot it. Must precede any write in this transaction.
  // A tenant-wide cap is shared by every use case, so it has its own lock, always taken first.
  const cap = await getTenantBudgetCapMinor(tx);
  if (cap !== null) {
    await lockBudget(tx, "*");
    if (await getMonthlySpendMinor(tx, null) + ESTIMATED_AI_RUN_COST_MINOR > cap) {
      throw new AppError(
        "RATE_LIMITED",
        "Monthly AI budget for this organization is used up. Continue with the manual control workflow.",
        undefined,
        secondsUntilNextMonthUtc()
      );
    }
  }
  await lockBudget(tx, uc.key);
  const spentMinor = await getMonthlySpendMinor(tx, uc.key);
  if (uc.monthlyBudgetMinor > 0) {
    setAiBudgetUtilizationRatio(Math.min(1, spentMinor / uc.monthlyBudgetMinor), `${tx.tenantId}:${uc.key}`);
  }
  const raw = await callModel(uc, prompt, undefined, spentMinor);

  let parsedRaw: unknown = null;
  try {
    parsedRaw = JSON.parse(raw.text);
  } catch {
    parsedRaw = { text: raw.text };
  }

  // 6. Validate the output with the 6 output validators
  const validation = validateOutput(parsedRaw, uc, items);
  const status = validation.ok ? "PROPOSED" : "REJECTED_BY_VALIDATOR";

  // 7. Persist context references, validated output, versions, and decision in ai_run
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  await tx.q(
    `INSERT INTO ai_run (
      id, tenant_id, use_case_key, use_case_version, actor_id, context_refs,
      output, status, validator_report, model_ref, prompt_version,
      tokens_in, tokens_out, cost_minor, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      runId,
      tx.tenantId,
      uc.key,
      uc.version,
      actor.principalId,
      JSON.stringify(input.contextRefs),
      validation.ok ? JSON.stringify(validation.value) : null,
      status,
      JSON.stringify(validation.report),
      uc.modelRef,
      uc.promptVersion,
      raw.usage.tokensIn,
      raw.usage.tokensOut,
      raw.usage.costMinor,
      now
    ]
  );

  return {
    id: runId,
    tenantId: tx.tenantId,
    useCaseKey: uc.key,
    useCaseVersion: uc.version,
    actorId: actor.principalId,
    contextRefs: input.contextRefs,
    output: validation.ok ? validation.value : null,
    status,
    validatorReport: validation.report,
    modelRef: uc.modelRef,
    promptVersion: uc.promptVersion,
    tokensIn: raw.usage.tokensIn,
    tokensOut: raw.usage.tokensOut,
    costMinor: raw.usage.costMinor,
    createdAt: now
  };
}
