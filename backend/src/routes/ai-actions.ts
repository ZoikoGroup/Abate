// backend/src/routes/ai-actions.ts
import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { toErrorResponse, AppError } from "../platform/errors";
import { runCommand, computeRequestHash } from "../platform/command";
import {
  ExplainReleaseInput,
  DraftCauseInput,
  DraftControlInput,
  ActionProposalInput,
  ActionDispatchInput
} from "../contracts";
import { authenticate, resolveActor, authorize } from "../domains/tenant/auth";
import {
  runAiUseCase,
  acceptAiRun,
  discardAiRun,
  getKillSwitches,
  getAiQuotaStatus
} from "../domains/ai";
import { proposeAction, dispatchAction, reconcileUnknownOutcome } from "../domains/actions";
import { withTenant, withOps } from "../platform/db/with-tenant";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import { getHeader, parseLimit } from "./helpers";

export function registerAiActionRoutes(app: Express): void {
  // -------------------------------------------------------------
  // Domain S08 & S09: Phase 6 Bounded AI & Safe Action Execution Endpoints
  // -------------------------------------------------------------

  // Helper for idempotent & audited AI use-case invocation (always writes audit_event + ai.run.completed outbox event)
  async function executeAiEndpoint(
    req: Request,
    operation: string,
    useCaseKey: string,
    payloadForHash: unknown,
    fn: (tx: any, actor: any) => Promise<any>,
    actor: any,
    tenantId: string,
    purpose: string
  ): Promise<any> {
    const idempotencyKey =
      getHeader(req, "idempotency-key") ||
      getHeader(req, "x-idempotency-key") ||
      `auto:${crypto.randomUUID()}`;
    const cmdRes = await runCommand({
      tenantId,
      operation,
      idempotencyKey,
      requestHash: computeRequestHash({ useCaseKey, ...(payloadForHash as object) }),
      actor,
      body: async (tx) => {
        const result = await fn(tx, actor);
        return {
          result,
          audit: {
            purpose,
            command: operation,
            resourceType: "ai_run",
            resourceId: result.id,
            resourceVersion: 1,
            result: "SUCCESS",
            evidenceRefs: [`ai_run/${result.id}`]
          },
          events: [{
            aggregate: "ai_run",
            aggregateId: result.id,
            aggregateVersion: 1,
            eventType: "ai.run.completed",
            schemaVersion: "v1.0",
            purpose,
            refs: [`ai_run/${result.id}`, `use_case/${useCaseKey}`]
          }]
        };
      }
    });
    return cmdRes.body;
  }

  // AI Explain Release (Domain S08)
  app.post("/api/v2/ai/explain-release", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai.run.execute", { tenantId: who.tenantId }, who.purpose);
      const input = ExplainReleaseInput.parse(req.body);

      const out = await executeAiEndpoint(
        req,
        "ai.explain_release",
        "explain_release",
        input,
        async (tx, resolvedActor) =>
          runAiUseCase(tx, resolvedActor, "explain_release", {
            contextRefs: [{ type: "RELEASE", id: input.releaseId }],
            question: input.question
          }),
        actor,
        who.tenantId,
        who.purpose
      );

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // AI Draft Cause Hypotheses (Domain S08)
  app.post("/api/v2/ai/draft-cause", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai.run.execute", { tenantId: who.tenantId }, who.purpose);
      const input = DraftCauseInput.parse(req.body);

      const out = await executeAiEndpoint(
        req,
        "ai.draft_cause",
        "draft_cause",
        input,
        async (tx, resolvedActor) => {
          const hRes = await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2", [input.hazardId, who.tenantId]);
          if (!hRes.rowCount || hRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Hazard not found for cause drafting.");
          }
          const hazard = hRes.rows[0];
          return await runAiUseCase(tx, resolvedActor, "draft_cause", {
            contextRefs: [{ type: "RELEASE", id: hazard.originating_release_id }],
            question: `Suggest organizational cause hypotheses for hazard: ${hazard.title}`
          });
        },
        actor,
        who.tenantId,
        who.purpose
      );

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // AI Draft Control Parameters (Domain S08)
  app.post("/api/v2/ai/draft-control", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai.run.execute", { tenantId: who.tenantId }, who.purpose);
      const input = DraftControlInput.parse(req.body);

      const out = await executeAiEndpoint(
        req,
        "ai.draft_control",
        "draft_control",
        input,
        async (tx, resolvedActor) => {
          const hRes = await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2", [input.hazardId, who.tenantId]);
          if (!hRes.rowCount || hRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Hazard not found for control drafting.");
          }
          const hazard = hRes.rows[0];
          return await runAiUseCase(tx, resolvedActor, "draft_control", {
            contextRefs: [{ type: "RELEASE", id: hazard.originating_release_id }],
            question: `Draft workplace risk controls for hazard: ${hazard.title}`
          });
        },
        actor,
        who.tenantId,
        who.purpose
      );

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  const AcceptAiRunInput = z.object({
    hazardId: z.string().uuid().optional(),
    causeStatement: z.string().min(1).max(2000).optional(),
    causeId: z.string().uuid().optional(),
    controlScope: z.string().min(1).max(2000).optional(),
    controlObjective: z.string().min(1).max(2000).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
  }).strict();

  // Accept AI Proposal (Domain S08)
  app.post("/api/v2/ai/runs/:id/accept", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai.run.accept", { tenantId: who.tenantId }, who.purpose);
      const parsedBody = AcceptAiRunInput.parse(req.body ?? {});
      const runId = String(req.params.id);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "ai.run.accept",
        idempotencyKey,
        requestHash: computeRequestHash({ runId, ...parsedBody }),
        actor,
        body: async (tx) => {
          const result = await acceptAiRun(tx, actor, runId, parsedBody);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "ai.run.accept",
              resourceType: "ai_run",
              resourceId: runId,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`ai_run/${runId}`, result.decisionRef]
            },
            events: [{
              aggregate: "ai_run",
              aggregateId: runId,
              aggregateVersion: 1,
              eventType: "ai.run.accepted",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`ai_run/${runId}`, result.decisionRef]
            }]
          };
        }
      });

      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Discard AI Proposal (Domain S08)
  app.post("/api/v2/ai/runs/:id/discard", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "ai.run.accept", { tenantId: who.tenantId }, who.purpose);
      const runId = String(req.params.id);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "ai.run.discard",
        idempotencyKey,
        requestHash: computeRequestHash({ runId }),
        actor,
        body: async (tx) => {
          const result = await discardAiRun(tx, actor, runId);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "ai.run.discard",
              resourceType: "ai_run",
              resourceId: runId,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`ai_run/${runId}`]
            },
            events: []
          };
        }
      });

      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List AI Runs for Tenant
  app.get("/api/v2/ai/runs", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "status", "useCaseKey"]);
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "ai.run.read", { tenantId: who.tenantId }, who.purpose);
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
      const ucFilter = typeof req.query.useCaseKey === "string" ? req.query.useCaseKey.trim().toLowerCase() : "";
      const rows = await withTenant(who.tenantId, async (tx) => {
        const res = await tx.q(`SELECT * FROM ai_run WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 500`, [who.tenantId]);
        return res.rows;
      });
      const filtered = rows.filter((r: any) => {
        if (statusFilter && String(r.status || "").toUpperCase() !== statusFilter) return false;
        if (ucFilter && String(r.use_case_key || "").toLowerCase() !== ucFilter) return false;
        return true;
      });
      const page = applyCursorPagination(filtered, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 100, 500),
        getKey: (r: any) => String(r.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Per-tenant AI Quota Status (usage, remaining budget, window reset, kill switches)
  app.get("/api/v2/ai/quota", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "ai.run.read", { tenantId: who.tenantId }, who.purpose);
      const out = await withTenant(who.tenantId, async (tx) => getAiQuotaStatus(tx));
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });


  // Tenants may see which AI features are switched off (no tenant data involved; read via abate_ops)
  app.get("/api/v2/ai/kill-switches", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "ai.kill_switch.read", undefined, who.purpose);
      const rows = await withOps(tx => getKillSwitches(tx));
      res.status(200).json(rows.map((r) => ({ ...r, canToggle: false })));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Propose External Action with Grant Token (Domain S09)
  app.post("/api/v2/actions/proposals", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      res.status(201).json(await proposeAction({ who, actor, input: ActionProposalInput.parse(req.body) }));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Dispatch External Action (Domain S09): grant bound to tenant + attempt; tool/target/params from the stored attempt
  app.post("/api/v2/actions/:id/dispatch", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const bodyObj = req.body && typeof req.body === "object" ? req.body : {};
      const parsedDispatch = ActionDispatchInput.parse({
        ...bodyObj,
        params: bodyObj.params ?? {},
        grantToken: getHeader(req, "x-action-grant") || bodyObj.grantToken
      });
      const out = await dispatchAction({
        who,
        actor,
        attemptId: String(req.params.id),
        input: parsedDispatch
      });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List Action Attempts for caller's tenant (Domain S09)
  app.get("/api/v2/actions", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "state", "tool"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "action.read", { tenantId: who.tenantId }, who.purpose);
      const limit = parseLimit(req, 100, 500);
      const stateFilter = typeof req.query.state === "string" ? req.query.state.trim().toUpperCase() : "";
      const toolFilter = typeof req.query.tool === "string" ? req.query.tool.trim().toLowerCase() : "";
      const allItems = await withTenant(who.tenantId, async (tx) => {
        const r = await tx.q("SELECT * FROM action_attempt ORDER BY created_at DESC, id DESC LIMIT 500");
        return r.rows;
      });
      const filtered = allItems.filter((a: any) => {
        if (stateFilter && String(a.state || "").toUpperCase() !== stateFilter) return false;
        if (toolFilter && String(a.tool || "").toLowerCase() !== toolFilter) return false;
        return true;
      });
      const page = applyCursorPagination(filtered, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (a: any) => String(a.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json({ items: page.items, nextCursor: page.nextCursor, hasMore: page.hasMore });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Reconcile UNKNOWN_OUTCOME Action Attempt against provider receipt before any retry (Phase 6 Step 9)
  app.post("/api/v2/actions/:id/reconcile", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "action.dispatch", { tenantId: who.tenantId }, who.purpose);
      const out = await reconcileUnknownOutcome(who.tenantId, String(req.params.id), { actor, purpose: who.purpose });
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Domain S13 & S14: Phase 7 Work-Design Outcomes & AI Change Endpoints
}
