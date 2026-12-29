// backend/src/routes/planes.ts
import crypto from "node:crypto";
import { z } from "zod";
import type { Express, Request, Response } from "express";
import { toErrorResponse, AppError } from "../platform/errors";
import { runCommand, computeRequestHash, writeAudit } from "../platform/command";
import {
  CreateOutcomeDefinitionInput,
  EvaluateOutcomeInput,
  ToggleFeatureFlagInput,
  CreateAiChangeProfileInput,
  AdvanceAssessmentInput
} from "../contracts";
import { authenticate, resolveActor, authorize } from "../domains/tenant/auth";
import {
  setFeatureFlag,
  listFeatureFlags,
  requireFeatureFlag,
  createOutcomeDefinition,
  approveOutcomeDefinition,
  getOutcomeDefinition,
  listOutcomeDefinitions,
  evaluateOutcome,
  getOutcomeEvaluation,
  listOutcomeEvaluations
} from "../domains/performance";
import {
  registerAiChangeProfile,
  createAssessment,
  advanceAssessment,
  getAssessment,
  listAssessments,
  suggestAiChangeHazards
} from "../domains/aichange";
import { getRelease } from "../domains/privacy";
import { canTenantFeature } from "../domains/lifecycle";
import { withTenant, withPerformance } from "../platform/db/with-tenant";
import { getHeader } from "./helpers";

const SuggestHazardsInput = z.object({
  baselineReleaseId: z.string().trim().uuid()
}).strict();

/** Record ids are uuids; anything else names nothing. */
function recordId(value: unknown): string {
  const parsed = z.string().uuid().safeParse(value);
  if (!parsed.success) throw new AppError("NOT_FOUND");
  return parsed.data;
}

export function registerPlanesRoutes(app: Express): void {
  // -------------------------------------------------------------

  // Feature Flags: list and toggle
  app.get("/api/v2/flags", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "flags.read", { tenantId: who.tenantId }, who.purpose);
      const flags = await withTenant(who.tenantId, async (tx) => {
        return await listFeatureFlags(tx, who.tenantId);
      });
      res.status(200).json(flags);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/flags", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "flags.manage", { tenantId: who.tenantId }, who.purpose);
      const input = ToggleFeatureFlagInput.parse(req.body);
      if (input.tenantId && input.tenantId !== who.tenantId) {
        throw new AppError("FORBIDDEN", "Feature flags can only be changed for the authenticated tenant.");
      }
      // Plane B outcomes and AI Work-Design Change activation require Platform Super Admin four-eyes approval
      // (/api/v2/admin/feature-flags). Tenant admins may disable flags for their own tenant but cannot self-enable them.
      if (input.enabled && (input.flag === "outcomes_plane_b" || input.flag === "ai_change_assessment")) {
        throw new AppError(
          "FORBIDDEN",
          `Enabling '${input.flag}' requires platform Super Admin authority with four-eyes approval.`
        );
      }
      const out = await withTenant(who.tenantId, async (tx) => {
        const updated = await setFeatureFlag(tx, input.flag, input.enabled, actor.principalId, who.tenantId);
        await writeAudit(tx, actor, {
          purpose: who.purpose,
          command: "flags.set",
          resourceType: "feature_flag",
          resourceId: input.flag,
          resourceVersion: 1,
          result: "SUCCESS",
          evidenceRefs: [`flag/${input.flag}`, `enabled:${Boolean(input.enabled)}`]
        });
        return updated;
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Domain S13: Outcomes Definitions
  app.post("/api/v2/outcomes/definitions", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.manage", { tenantId: who.tenantId }, who.purpose);
      const input = CreateOutcomeDefinitionInput.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;
      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "performance.outcome.define",
        idempotencyKey,
        requestHash: computeRequestHash(input),
        actor,
        poolRole: "performance",
        body: async (tx) => {
          await requireFeatureFlag(tx, who.tenantId, "outcomes_plane_b");
          const result = await createOutcomeDefinition(tx, input);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "performance.outcome.define",
              resourceType: "outcome_definition",
              resourceId: result.id,
              resourceVersion: result.version,
              result: "SUCCESS",
              evidenceRefs: [
                `outcome_definition/${result.id}`,
                `outcome_key/${result.outcomeId}@v${result.version}`
              ]
            },
            events: [{
              aggregate: "outcome_definition",
              aggregateId: result.id,
              aggregateVersion: result.version,
              eventType: "performance.outcome.defined",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [
                `outcome_definition/${result.id}`,
                `outcome_key/${result.outcomeId}@v${result.version}`
              ]
            }]
          };
        }
      });
      res.status(201).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/outcomes/definitions/:id/approve", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.manage", { tenantId: who.tenantId }, who.purpose);
      const outcomeId = String(req.params.id);
      const version = Number(req.query.version) || 1;
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;
      // Approval decides which definitions evaluations may use, so it is audited like every other command.
      const { body: out } = await runCommand({
        tenantId: who.tenantId,
        operation: "performance.outcome.approve",
        idempotencyKey,
        requestHash: computeRequestHash({ outcomeId, version }),
        actor,
        poolRole: "performance",
        body: async (tx) => {
          await requireFeatureFlag(tx, who.tenantId, "outcomes_plane_b");
          const result = await approveOutcomeDefinition(tx, outcomeId, version);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "performance.outcome.approve",
              resourceType: "outcome_definition",
              resourceId: result.id,
              resourceVersion: result.version,
              result: "SUCCESS",
              evidenceRefs: [`outcome_definition/${result.id}`, `outcome_key/${result.outcomeId}@v${result.version}`]
            },
            events: []
          };
        }
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/outcomes/definitions", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withTenant(who.tenantId, async (tx) => {
        return await listOutcomeDefinitions(tx);
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/outcomes/definitions/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withTenant(who.tenantId, async (tx) => {
        return await getOutcomeDefinition(tx, String(req.params.id), Number(req.query.version) || 1);
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Domain S13: Outcomes Evaluations (Plane B - runs on abate_performance pool with write_plane = 'B')
  app.post("/api/v2/outcomes/evaluations", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.manage", { tenantId: who.tenantId }, who.purpose);
      const input = EvaluateOutcomeInput.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;
      // Plane B write with its audit record in the same transaction; evaluateOutcome emits its own outbox event.
      const { body: out } = await runCommand({
        tenantId: who.tenantId,
        operation: "performance.outcome.evaluate",
        idempotencyKey,
        requestHash: computeRequestHash(input),
        actor,
        poolRole: "performance",
        body: async (tx) => {
          const result = await evaluateOutcome(tx, actor, input);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "performance.outcome.evaluate",
              resourceType: "outcome_evaluation",
              resourceId: result.id,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`outcome_evaluation/${result.id}`, `release/${input.releaseId}`]
            },
            events: []
          };
        }
      });
      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/outcomes/evaluations", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withPerformance(who.tenantId, async (tx) => {
        return await listOutcomeEvaluations(tx, who.tenantId);
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/outcomes/evaluations/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withPerformance(who.tenantId, async (tx) => {
        return await getOutcomeEvaluation(tx, who.tenantId, recordId(req.params.id));
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Plane B Release Read Path (Refuses Plane-A release from Plane-B outcome endpoint)
  app.get("/api/v2/outcomes/releases/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "outcomes.read", { tenantId: who.tenantId }, who.purpose);
      const release = await getRelease(actor, recordId(req.params.id), "B");
      res.status(200).json(release);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Domain S14: AI Change Profiles & Assessments (abate_performance pool, atomic audit + outbox)
  app.post("/api/v2/ai-changes", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.manage", { tenantId: who.tenantId }, who.purpose);
      const input = CreateAiChangeProfileInput.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;
      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "aichange.create",
        idempotencyKey,
        requestHash: computeRequestHash(input),
        actor,
        poolRole: "performance",
        body: async (tx) => {
          await requireFeatureFlag(tx, who.tenantId, "ai_change_assessment");
          const profile = await registerAiChangeProfile(tx, actor, input);
          const assessment = await createAssessment(tx, actor, { profileId: profile.id, profileVersion: profile.version });
          return {
            result: { profile, assessment },
            audit: {
              purpose: who.purpose,
              command: "aichange.create",
              resourceType: "ai_change_assessment",
              resourceId: assessment.id,
              resourceVersion: assessment.version,
              result: "SUCCESS",
              evidenceRefs: [`ai_change_profile/${profile.id}`, `ai_change_assessment/${assessment.id}`]
            },
            events: [{
              aggregate: "ai_change_assessment",
              aggregateId: assessment.id,
              aggregateVersion: assessment.version,
              eventType: "aichange.created",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`ai_change_assessment/${assessment.id}`]
            }]
          };
        }
      });
      res.status(201).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/ai-changes", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withPerformance(who.tenantId, async (tx) => {
        return await listAssessments(tx, who.tenantId);
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/ai-changes/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withPerformance(who.tenantId, async (tx) => {
        return await getAssessment(tx, who.tenantId, recordId(req.params.id));
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/ai-changes/:id/advance", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.manage", { tenantId: who.tenantId }, who.purpose);
      const ifMatchHeader = getHeader(req, "if-match");
      const ifMatch = ifMatchHeader ? parseInt(ifMatchHeader.replace(/"/g, ""), 10) : Number(req.body?.version);
      if (!ifMatch || isNaN(ifMatch)) {
        throw new AppError("VALIDATION", "Header 'If-Match' (or body.version) is required for stage advance.");
      }
      const input = AdvanceAssessmentInput.parse(req.body);
      const assessmentId = recordId(req.params.id);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;
      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "aichange.advance",
        idempotencyKey,
        requestHash: computeRequestHash({ assessmentId, ifMatch, ...input }),
        actor,
        poolRole: "performance",
        body: async (tx) => {
          await requireFeatureFlag(tx, who.tenantId, "ai_change_assessment");
          const result = await advanceAssessment(tx, actor, assessmentId, input.to, ifMatch, input);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "aichange.advance",
              resourceType: "ai_change_assessment",
              resourceId: assessmentId,
              resourceVersion: result.version,
              result: "SUCCESS",
              evidenceRefs: [`ai_change_assessment/${assessmentId}`, `stage/${result.stage}`]
            },
            events: [{
              aggregate: "ai_change_assessment",
              aggregateId: assessmentId,
              aggregateVersion: result.version,
              eventType: "aichange.advanced",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`ai_change_assessment/${assessmentId}`, `stage/${result.stage}`]
            }]
          };
        }
      });
      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 7 Step 7: Draft-only AI-Change Assistant (reads released evidence only; output is strictly a proposal)
  app.post("/api/v2/ai-changes/:id/suggest-hazards", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.manage", { tenantId: who.tenantId }, who.purpose);
      const assessmentId = recordId(req.params.id);
      // Creating an ai_run spends tenant AI quota, so this is a state-changing command like the rest:
      // an Idempotency-Key is required and the run is audited in the same transaction as the run itself.
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key");
      if (!idempotencyKey) {
        throw new AppError("VALIDATION", "Header 'Idempotency-Key' is required for all state-changing commands.", undefined, undefined, ["Idempotency-Key"]);
      }
      // Strict contract like every other route: a UUID is required and unknown fields are refused, so a bad id
      // fails here with a 400 instead of reaching the database as a malformed uuid.
      const { baselineReleaseId } = SuggestHazardsInput.parse(req.body ?? {});
      const { body: out } = await runCommand({
        tenantId: who.tenantId,
        operation: "ai_change.suggest_hazards",
        idempotencyKey,
        requestHash: computeRequestHash({ assessmentId, baselineReleaseId }),
        actor,
        body: async (tx) => {
          await requireFeatureFlag(tx, who.tenantId, "ai_change_assessment");
          const assessment = await getAssessment(tx, who.tenantId, assessmentId);
          const run = await suggestAiChangeHazards(tx, actor, assessment.profileId, baselineReleaseId);
          return {
            result: run,
            audit: {
              purpose: who.purpose,
              command: "ai_change.suggest_hazards",
              resourceType: "ai_run",
              resourceId: run.id,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`ai_run/${run.id}`, `assessment/${assessmentId}`, `release/${baselineReleaseId}`]
            },
            events: []
          };
        }
      });
      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 7: Structured AI Work-Design Change Assessment Report Export (Plane B only, content-hashed)
  app.get("/api/v2/ai-changes/:id/export", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai_change.read", { tenantId: who.tenantId }, who.purpose);
      const assessmentId = String(req.params.id);

      const report = await withTenant(who.tenantId, async (tx) => {
        await requireFeatureFlag(tx, who.tenantId, "ai_change_assessment");
        const assessment = await getAssessment(tx, who.tenantId, assessmentId);
        const exportedAt = new Date().toISOString();
        const body = {
          schema: "abate.ai-change-assessment-report.v1",
          plane: "B",
          tenantId: who.tenantId,
          assessmentId: assessment.id,
          profileId: assessment.profileId,
          stage: assessment.stage,
          version: assessment.version,
          comparisonBasis: (assessment as any).comparisonBasis ?? (assessment as any).comparison_basis ?? "BEFORE_AFTER_RELEASED_COHORT",
          confounders: (assessment as any).confounders ?? [],
          openObligations: (assessment as any).openObligations ?? [],
          exportedAt
        };
        const manifestHash = crypto.createHash("sha256").update(JSON.stringify(body), "utf8").digest("hex");
        return { ...body, manifestHash };
      });
      res.status(200).json(report);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

}
