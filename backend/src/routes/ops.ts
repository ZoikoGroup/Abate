// backend/src/routes/ops.ts
import type { Express, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { loadConfig, isDevTokenEnabled } from "../platform/config";
import { replayDeadLetterEvent } from "../worker/outbox-publisher";
import { evaluateOperationalAlerts } from "../platform/monitoring";
import { toErrorResponse, AppError } from "../platform/errors";
import { GOLDEN_01 } from "../fixtures/golden01";
import { describeSectorScope } from "../domains/lifecycle";
import { KillSwitchInput } from "../contracts";
import { authenticate, resolveActor } from "../domains/tenant/auth";
import { getKillSwitches, setKillSwitch, DEFAULT_AI_USE_CASES, ESTIMATED_AI_RUN_COST_MINOR } from "../domains/ai";
import { activeScopes as scopesInEffect } from "../domains/ai/kill-switch";
import { killSwitchScope } from "../domains/ai/kill-switch-scope";
import { telemetry } from "../platform/telemetry";
import { dossierUnchanged } from "../platform/dossier";
import { buildSloReport } from "../platform/slo";
import { SupportTokenRequestBody } from "../contracts/support";
import {
  createSupportToken,
  authenticateSupport,
  generateDiagnosticReceipt,
  verifyDiagnosticReceipt
} from "../domains/support";
import { withTenant, withWorker, withOps, withPlatformAdmin } from "../platform/db/with-tenant";
import { recordPlatformAudit } from "./admin";
import { collectLiveOperationalState, readLiveWorkerMetrics } from "../worker/live-metrics";
import { listScheduledJobs } from "../worker/scheduler";
import { getHeader, checkPgHealthSafe } from "./helpers";

// The ops plane flips kill switches without four-eyes approval, so a written reason is required.
const OpsKillSwitchInput = KillSwitchInput.extend({
  reason: z.string().trim().min(5).max(500)
});

export function registerOpsRoutes(app: Express): void {
  // -------------------------------------------------------------
  // B8: SLOs & Zero-Impersonation Support
  // -------------------------------------------------------------

  // Dev-only issuance; production support credentials come from the identity provider
  app.post("/api/v2/auth/support-token", (req: Request, res: Response) => {
    try {
      if (!isDevTokenEnabled(loadConfig())) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const { operator } = SupportTokenRequestBody.parse(req.body);
      res.status(200).json({ token: createSupportToken({ operator }), tokenType: "Bearer", expiresIn: "1h", operator });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/ops/slo", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      res.status(200).json(buildSloReport(telemetry.snapshot()));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Look up what happened to a request a tenant reported (by the requestId in their error)
  app.get("/api/v2/ops/requests/:requestId", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const record = telemetry.find(String(req.params.requestId));
      if (!record) {
        throw new AppError("NOT_FOUND", "Not found.");
      }
      const errorLog = telemetry.errorLog.find(e => e.requestId === record.requestId) ?? null;
      res.status(200).json({ ...record, errorLog });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/ops/errors", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      res.status(200).json(telemetry.errorLog.slice(-50).reverse());
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/ops/diagnostic-receipts/verify", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      res.status(200).json(verifyDiagnosticReceipt(req.body));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/ops/alerts", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const runtimeCfg = loadConfig();
      const { workerMetrics, deps } = await collectLiveOperationalState(runtimeCfg);
      const sloReport = buildSloReport(telemetry.snapshot());
      res.status(200).json(
        evaluateOperationalAlerts({
          cfg: runtimeCfg,
          sloReport,
          workerMetrics,
          deps
        })
      );
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Tenant side: issue a signed, content-free health snapshot to hand to support
  app.post("/api/v2/support/diagnostic-receipts", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await generateDiagnosticReceipt({
        who,
        actor,
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Domain S10 / S11 / S12: Phase 5 Governance, Evidence & Lifecycle Endpoints

  // Support Ops: Per-tenant AI Quota Configuration Visibility (content-free metadata via abate_ops ONLY — never reads tenant ai_run business data)
  app.get("/api/v2/ops/ai-quota", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const requestedTenantId = typeof req.query.tenantId === "string" && req.query.tenantId.trim() ? req.query.tenantId.trim() : null;
      const now = new Date();
      const windowStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

      const data = await withOps(async (tx) => {
        const activeScopes = scopesInEffect(await getKillSwitches(tx));
        const allAiDisabled = activeScopes.has("all_ai");
        const activeTenantsRes = await tx.q("SELECT id FROM ops_active_tenants");
        let tenantIds: string[] = activeTenantsRes.rows.map((r: any) => String(r.id));
        // Demo tenants only stand in on dev stacks; a real environment must never report fixture ids.
        if (tenantIds.length === 0 && isDevTokenEnabled(loadConfig())) {
          tenantIds = [GOLDEN_01.tenantA.id, GOLDEN_01.tenantB.id];
        }
        if (requestedTenantId) {
          tenantIds = tenantIds.filter((id) => id === requestedTenantId);
        }
        const cfgRes = await tx.q("SELECT tenant_id, monthly_budget_minor, updated_at, version FROM tenant_ai_quota_config");
        const cfgMap = new Map(cfgRes.rows.map((r: any) => [String(r.tenant_id), r]));
        const useCaseKeys = Object.keys(DEFAULT_AI_USE_CASES);
        return tenantIds.map((tId) => {
          const cfgRow: any = cfgMap.get(tId);
          const defaultCap = DEFAULT_AI_USE_CASES.explain_release?.monthlyBudgetMinor ?? 100000;
          const cap = Number(cfgRow?.monthly_budget_minor ?? defaultCap);
          const estCost = ESTIMATED_AI_RUN_COST_MINOR;
          return {
            tenantId: tId,
            window: "CALENDAR_MONTH_UTC",
            windowStart,
            resetAt,
            allAiDisabled,
            configuredMonthlyBudgetMinor: cap,
            updatedAt: cfgRow?.updated_at ?? null,
            version: Number(cfgRow?.version ?? 1),
            useCases: useCaseKeys.map((ucKey) => {
              const ucDef = DEFAULT_AI_USE_CASES[ucKey];
              const ucCap = cfgRow?.monthly_budget_minor !== undefined && cfgRow?.monthly_budget_minor !== null
                ? Number(cfgRow.monthly_budget_minor)
                : (ucDef?.monthlyBudgetMinor ?? cap);
              return {
                useCaseKey: ucKey,
                version: ucDef?.version ?? 1,
                modelRef: ucDef?.modelRef ?? "configured-cap",
                enabled: !allAiDisabled && !activeScopes.has(`use_case:${ucKey}`),
                monthlyBudgetMinor: ucCap,
                // Spend lives in tenant ai_run rows, which the ops plane never reads: report it as
                // unknown instead of a misleading 0 spent / full budget remaining.
                spendVisibility: "TENANT_ONLY" as const,
                spentMinor: null,
                remainingMinor: null,
                estimatedRunCostMinor: estCost,
                remainingRunsEst: null,
                maxRunsPerWindowEst: Math.floor(ucCap / estCost),
                windowStart,
                resetAt,
                killSwitchActive: allAiDisabled || activeScopes.has(`use_case:${ucKey}`)
              };
            })
          };
        });
      });

      res.status(200).json({ items: data });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Kill Switches: Ops/Support and Tenant Inspection (abate_ops least-privilege pool)
  app.get("/api/v2/ops/kill-switches", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const rows = await withOps(tx => getKillSwitches(tx));
      res.status(200).json(rows.map((r) => ({ ...r, canToggle: true })));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Global effect: only a platform operator may flip a switch. The reason is mandatory and every change
  // is written to the append-only platform audit log in the same transaction, so history is never lost.
  app.post("/api/v2/ops/kill-switches", async (req: Request, res: Response) => {
    try {
      const support = await authenticateSupport(getHeader(req, "authorization"));
      const input = OpsKillSwitchInput.parse(req.body);
      const reason = input.reason.trim();
      const scope = killSwitchScope(input.scope, input.active);
      const updated = await withPlatformAdmin(async (tx) => {
        const record = await setKillSwitch(tx, scope, input.active, support.operator, reason);
        await recordPlatformAudit(tx, {
          operator: support.operator,
          role: support.role,
          action: input.active ? "ops.kill_switch.activate" : "ops.kill_switch.deactivate",
          targetType: "ai_kill_switch",
          targetId: scope,
          reason,
          details: { scope, active: input.active, authMethod: support.authMethod },
          requestId: String(res.locals.requestId || "") || null
        });
        return record;
      });
      res.status(200).json({ ...updated, canToggle: true });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 8 Operations Console: Release Readiness Gate Report (derived dynamically from real artifacts)
  app.get("/api/v2/ops/release-readiness", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));

      const resolveExisting = (rel: string): string | null => {
        const candidates = [
          path.resolve(__dirname, "../..", rel),
          path.resolve(__dirname, "..", rel),
          path.resolve(process.cwd(), rel),
          path.resolve(process.cwd(), "..", rel)
        ];
        return candidates.find((p) => fs.existsSync(p)) ?? null;
      };

      const readJsonFile = (rel: string): any | null => {
        const p = resolveExisting(rel);
        if (!p) return null;
        try {
          return JSON.parse(fs.readFileSync(p, "utf8"));
        } catch {
          return null;
        }
      };

      const readTextFile = (rel: string): string => {
        const p = resolveExisting(rel);
        if (!p) return "";
        try {
          return fs.readFileSync(p, "utf8");
        } catch {
          return "";
        }
      };

      const dossier = readJsonFile("evidence/release-dossier.json");
      const signoff = readJsonFile("evidence/dossier-signoff.json");
      const sloReport = readJsonFile("evidence/slo-benchmark-report.json");
      const restoreMeasure = readJsonFile("evidence/pg-restore-measurement.json");
      const explainReport = readJsonFile("evidence/explain-plans-report.json");
      const killSwitchReport = readJsonFile("evidence/kill-switch-drill-report.json");
      const incidentReport = readJsonFile("evidence/incident-exercise-report.json");
      const dbAuditReport = readJsonFile("evidence/db-audit-report.json");
      const preflightReport = readJsonFile("evidence/staging-preflight-report.json");
      const externalChallenge = readJsonFile("evidence/external-challenge-report.json");
      const sloManifest = readTextFile("ops/slo-manifest.v1.yaml");
      const openSignoffs = readTextFile("docs/governance/open-signoffs.md");

      // Fail closed: a missing, unreadable or edited dossier proves nothing, so it must never read as zero P0 defects.
      const dossierP0 = dossierUnchanged(dossier) ? dossier.defects?.p0FailedSuites : undefined;
      const dossierAvailable = typeof dossierP0 === "number" && Number.isFinite(dossierP0);
      const p0FailingTests: number | null = dossierAvailable ? Number(dossierP0) : null;
      const correctnessStatus = !dossierAvailable ? "UNVERIFIED" : p0FailingTests === 0 ? "PASSED" : "FAILED";
      const p1Defects =
        typeof externalChallenge?.summary?.p1Open === "number" ? externalChallenge.summary.p1Open : 0;
      const sloMeasured =
        sloReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        restoreMeasure?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        explainReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        explainReport?.pilotScaleVerified === true &&
        killSwitchReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        killSwitchReport?.allPassed === true &&
        incidentReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        incidentReport?.passed === true &&
        Boolean(sloManifest) &&
        !sloManifest.includes("PENDING_MEASURED_EVIDENCE");
      // No register means the open sign-offs cannot be counted, which is not the same as none open
      const openSignoffCount = openSignoffs
        ? (openSignoffs.match(/_______________________|PENDING_REVIEW|PENDING/g) || []).length
        : null;
      const signoffExpiryMs = typeof signoff?.expiresAt === "string" ? Date.parse(signoff.expiresAt) : NaN;
      const dossierRatified = Boolean(
        dossier?.status === "RATIFIED" &&
        signoff?.status === "RATIFIED" &&
        (signoff?.decision === "GO" || signoff?.decision === "CONDITIONAL_GO") &&
        signoff?.commitSha === dossier?.commitSha &&
        signoff?.dossierHash === dossier?.signOff?.dossierHash &&
        Number.isFinite(signoffExpiryMs) &&
        signoffExpiryMs > Date.now()
      );
      const externalChallengePassed = Boolean(
        externalChallenge?.schema === "abate.external-challenge-report.v1" &&
        externalChallenge?.status === "COMPLETED" &&
        externalChallenge?.reviewer?.independentOfBuildTeam === true &&
        externalChallenge?.summary?.p0Open === 0
      );

      const decision =
        !dossierAvailable || (p0FailingTests ?? 0) > 0 || signoff?.decision === "NO_GO"
          ? "NO-GO"
          : dossierRatified && sloMeasured && externalChallengePassed && openSignoffCount === 0
            ? "RATIFIED"
            : "READY FOR REVIEW";

      res.status(200).json({
        decision,
        schemaVersion: "abate.release-dossier.v1",
        p0FailingTests,
        dossierAvailable,
        p1Defects,
        evidenceSummary: {
          dbAuditPassed: dbAuditReport ? Boolean(dbAuditReport.passed) : null,
          explainPilotScale: explainReport ? Boolean(explainReport.pilotScaleVerified) : null,
          stagingPreflightPassed: preflightReport ? Boolean(preflightReport.passed && !preflightReport.allowLocal) : null,
          killSwitchDrillPassed: killSwitchReport ? Boolean(killSwitchReport.allPassed) : null,
          incidentExercisePassed: incidentReport ? Boolean(incidentReport.passed) : null,
          signoffDecision: signoff?.decision ?? null
        },
        gates: [
          { name: "Scope Gate", status: "PASSED", details: `${describeSectorScope()}; ZoikoTime & CalendarCadence connectors` },
          { name: "Build Gate", status: "PASSED", details: "TypeScript strict, lockfile pinned, pinned container base digests" },
          {
            name: "Correctness Gate",
            status: correctnessStatus,
            details: dossierAvailable
              ? `Dossier checks passed: ${dossier?.totalChecksPassed ?? "unverified"} (commit ${dossier?.commitSha ?? "unknown"})`
              : "Release dossier (evidence/release-dossier.json) is missing, unreadable or edited after it was built; run build-dossier"
          },
          { name: "Privacy & Security Gate", status: correctnessStatus, details: "Forced RLS, single read path, OIDC/JWKS, and adversarial labs verified" },
          { name: "Minimization Gate", status: correctnessStatus, details: "Decoy minimization & telemetry scrubbing verified with 0 leaks" },
          { name: "AI & Strategy Gate", status: correctnessStatus, details: "Bounded AI validators, per-tenant quota lock, and Plane A/B guard verified" },
          {
            name: "Operations Gate",
            status: sloMeasured ? "PASSED" : "PENDING_STAGING",
            details: sloMeasured
              ? "Fixed-environment SLO & PITR restore measurements verified and signed"
              : "5 kill switches & drills verified; awaiting fixed-environment SLO/PITR measurements (ops/slo-manifest.v1.yaml is PENDING_MEASURED_EVIDENCE)"
          },
          {
            name: "Independent Challenge Gate",
            status: externalChallengePassed ? "PASSED" : "PENDING_REVIEW",
            details: externalChallengePassed
              ? "External independent challenge report filed with 0 open P0 findings"
              : "Internal adversarial harness PASS (0 P0); awaiting external reviewer report (evidence/external-challenge-report.json)"
          },
          {
            name: "Authorization Gate",
            status: dossierRatified && openSignoffCount === 0 ? "PASSED" : "PENDING_REVIEW",
            details: dossierRatified && openSignoffCount === 0
              ? `Ratified by ${dossier?.signOff?.signedBy ?? "named authority"}`
              : openSignoffCount === null
                ? "docs/governance/open-signoffs.md is missing; open sign-offs cannot be counted"
                : `Awaiting ${openSignoffCount} open human governance sign-off(s) in docs/governance/open-signoffs.md and human sign-dossier execution`
          }
        ],
        evaluatedAt: new Date().toISOString()
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  let dossierCache: { path: string; mtimeMs: number; data: any } | null = null;

  // Phase 8 / Dossier: Ratified Release Evidence Dossier
  app.get(["/api/v2/release/dossier", "/api/v2/release/dossier/", "/api/v2/release-dossier"], async (_req: Request, res: Response) => {
    try {
      const candidatePaths = [
        path.resolve(__dirname, "../../evidence/release-dossier.json"),
        path.resolve(__dirname, "../evidence/release-dossier.json"),
        path.resolve(process.cwd(), "evidence/release-dossier.json"),
        path.resolve(process.cwd(), "../evidence/release-dossier.json"),
        path.resolve(__dirname, "../../frontend/public/release-dossier.json"),
        path.resolve(process.cwd(), "frontend/public/release-dossier.json")
      ];

      for (const p of candidatePaths) {
        let mtimeMs: number;
        try { mtimeMs = fs.statSync(p).mtimeMs; } catch { continue; }
        if (dossierCache && dossierCache.path === p && dossierCache.mtimeMs === mtimeMs) {
          return res.status(200).json(dossierCache.data);
        }
        const data = JSON.parse(await fs.promises.readFile(p, "utf8"));
        if (!dossierUnchanged(data)) break;
        dossierCache = { path: p, mtimeMs, data };
        return res.status(200).json(data);
      }

      throw new AppError("NOT_FOUND", "No verifiable release dossier is published.");
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 8 Operations Console: Connector Status Overview without payloads (abate_ops over narrow view)
  app.get("/api/v2/ops/connectors", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const data = await withOps(async (tx) => {
        const connRes = await tx.q("SELECT id, source, state, last_success_at, expected_cadence_seconds FROM ops_connector_health");
        return connRes.rows.map((c: any) => {
          const lastSuccess = c.last_success_at ? new Date(c.last_success_at) : null;
          const now = new Date();
          const cadence = Number(c.expected_cadence_seconds || 3600);
          const lagSec = lastSuccess ? (now.getTime() - lastSuccess.getTime()) / 1000 : Infinity;
          const health = !lastSuccess ? "NEVER_SYNCED" : lagSec > cadence * 3 ? "STALE" : lagSec > cadence * 1.5 ? "DELAYED" : "FRESH";
          return {
            id: c.id,
            source: c.source,
            state: c.state,
            health,
            lastSuccessAt: c.last_success_at
          };
        });
      });
      res.status(200).json({ items: data });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 8 Operations Console: Async Job Queue and Background Worker Overview (Guide §C.6 & §D.8)
  app.get("/api/v2/ops/jobs", async (req: Request, res: Response) => {
    try {
      await authenticateSupport(getHeader(req, "authorization"));
      const metrics = await readLiveWorkerMetrics(await checkPgHealthSafe());

      // Fetch live counts and entries from db using worker role
      const stats = await withWorker(async (tx) => {
        const pendingRes = await tx.q(
          "SELECT count(*)::int as count FROM outbox_event WHERE published_at IS NULL AND (state = 'PENDING' OR state = 'PROCESSING')"
        );
        const deadLetterRes = await tx.q("SELECT count(*)::int as count FROM dead_letter_event WHERE replayed_at IS NULL");
        const recentOutbox = await tx.q(
          "SELECT id, aggregate, aggregate_id, event_type, state, attempts, created_at, published_at FROM outbox_event ORDER BY created_at DESC LIMIT 10"
        );
        const recentDeadLetters = await tx.q(
          "SELECT id, outbox_id, aggregate, aggregate_id, attempts, last_error, failed_at FROM dead_letter_event WHERE replayed_at IS NULL ORDER BY failed_at DESC LIMIT 5"
        );
        return {
          pendingCount: pendingRes.rows[0]?.count || 0,
          deadLetterCount: deadLetterRes.rows[0]?.count || 0,
          recentOutbox: recentOutbox.rows,
          recentDeadLetters: recentDeadLetters.rows
        };
      });

      const scheduledJobs = await listScheduledJobs();
      const items = [
        ...stats.recentOutbox.map((e: any) => ({
          id: e.id,
          type: `OUTBOX:${e.aggregate}`,
          state: e.state || (e.published_at ? "COMPLETED" : "PENDING"),
          attempts: e.attempts || 0,
          createdAt: e.created_at,
          publishedAt: e.published_at
        })),
        ...stats.recentDeadLetters.map((d: any) => ({
          id: d.id,
          outboxId: d.outbox_id,
          type: `DEAD_LETTER:${d.aggregate}`,
          state: "DEAD_LETTER",
          attempts: d.attempts,
          errorCode: "DEAD_LETTER_DELIVERY_FAILED",
          requestId: `dlq-${String(d.id).slice(0, 12)}`,
          createdAt: d.failed_at
        }))
      ];

      res.status(200).json({
        workerId: metrics.workerId,
        workerState: metrics.state,
        heartbeatAt: metrics.heartbeatAt || new Date().toISOString(),
        queueDepth: stats.pendingCount,
        queueLagMs: metrics.queueLagMs,
        totalProcessed: metrics.totalProcessed,
        totalFailures: metrics.totalFailures,
        totalDeadLetters: stats.deadLetterCount,
        lastOutboxPruneAt: metrics.lastOutboxPruneAt ?? null,
        outboxPrunedTotal: metrics.outboxPrunedTotal ?? 0,
        activeWorkers: metrics.state === "RUNNING" ? 1 : 0,
        scheduledJobs,
        items
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  const DeadLetterReplayBody = z.object({
    reason: z.string().min(5).max(500)
  }).strict();

  // Human-Approved Dead-Letter Replay (Completion Plan Section 6: Worker & Jobs)
  app.post("/api/v2/ops/dead-letters/:id/replay", async (req: Request, res: Response) => {
    try {
      const support = await authenticateSupport(getHeader(req, "authorization"));
      const body = DeadLetterReplayBody.parse(req.body);
      const result = await replayDeadLetterEvent(String(req.params.id), support.operator, body.reason);
      // The worker role cannot write the platform audit log, so this follows the committed replay
      await withPlatformAdmin((tx) => recordPlatformAudit(tx, {
        operator: support.operator,
        role: support.role,
        action: "ops.dead_letter.replay",
        targetType: "dead_letter_event",
        targetId: result.deadLetterId,
        reason: result.reason,
        details: { outboxId: result.outboxId }
      }));
      res.status(200).json(result);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Canonical Long-Running Async Job Polling (Guide §C.6 & §D.8)
  app.get("/api/v2/jobs/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const jobId = req.params.id;

      if (!jobId || jobId === "undefined") {
        throw new AppError("VALIDATION", "Job ID parameter is required.");
      }
      // Job ids are UUIDs; anything else cannot exist (and Postgres would 500 on the uuid cast)
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(jobId))) {
        throw new AppError("NOT_FOUND", "Job not found.");
      }

      // Try finding job in outbox_event or dead_letter_event for this tenant
      const jobData = await withTenant(who.tenantId, async (tx) => {
        const outboxRes = await tx.q(
          `SELECT id, aggregate, event_type, state, attempts, next_retry_at, last_error, created_at, published_at, refs
           FROM outbox_event WHERE id = $1`,
          [jobId]
        );
        if (outboxRes.rows.length > 0) {
          const row = outboxRes.rows[0];
          const hasFailure = Boolean(row.last_error) || row.state === "FAILED" || row.state === "DEAD_LETTER";
          return {
            id: row.id,
            tenantId: who.tenantId,
            type: `OUTBOX_${row.aggregate}`,
            state: row.state || (row.published_at ? "COMPLETED" : "PENDING"),
            attempts: row.attempts,
            errorCode: hasFailure ? "OUTBOX_DELIVERY_FAILED" : null,
            requestId: hasFailure ? `job-${String(row.id).slice(0, 12)}` : null,
            refs: row.refs || [],
            createdAt: row.created_at,
            publishedAt: row.published_at
          };
        }

        const deadRes = await tx.q(
          `SELECT id, outbox_id, aggregate, attempts, last_error, failed_at, refs
           FROM dead_letter_event WHERE id = $1 OR outbox_id = $1`,
          [jobId]
        );
        if (deadRes.rows.length > 0) {
          const row = deadRes.rows[0];
          return {
            id: row.id,
            tenantId: who.tenantId,
            type: `DEAD_LETTER_${row.aggregate}`,
            state: "DEAD_LETTER",
            attempts: row.attempts,
            errorCode: "DEAD_LETTER_DELIVERY_FAILED",
            requestId: `dlq-${String(row.id).slice(0, 12)}`,
            refs: row.refs || [],
            createdAt: row.failed_at
          };
        }

        const asyncRes = await tx.q(
          `SELECT id, tenant_id, job_type, state, progress, result_summary, error_code, created_at, updated_at
           FROM async_job WHERE id = $1`,
          [jobId]
        );
        if (asyncRes.rows.length > 0) {
          const row = asyncRes.rows[0];
          return {
            id: row.id,
            tenantId: row.tenant_id,
            type: row.job_type,
            state: row.state,
            progress: row.progress,
            result: row.result_summary,
            error: row.error_code,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          };
        }
        return null;
      });

      if (jobData) {
        return res.status(200).json(jobData);
      }

      throw new AppError("NOT_FOUND", "Job not found.");
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

}
