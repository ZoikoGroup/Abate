// backend/src/routes/control.ts
import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { toErrorResponse, AppError } from "../platform/errors";
import { loadConfig, isHardenedEnv } from "../platform/config";
import { runCommand, computeRequestHash, writeAudit, type Actor } from "../platform/command";
import { authenticate, resolveActor, authorize, requireSeparationOfDuties } from "../domains/tenant/auth";
import { withTenant, type QueryFn } from "../platform/db/with-tenant";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import {
  CreateHazardInput,
  ProposeCauseInput,
  ReviewCauseInput,
  CreateControlInput,
  UpdateControlInput,
  ImplementationReceiptInput,
  PinVerificationPlanInput,
  ConcludeVerificationInput,
  SetDispositionInput,
  type ControlDetailView
} from "../contracts/control";
import { materialHash, computeAllowedActions, exportEvidencePackage, worsens, assertVerificationConcludable } from "../domains/control";
import { getReleaseTx } from "../domains/privacy";
import { resolvePolicy, recordDecisionEnvelope } from "../domains/lifecycle";
import { emitControlApprovalRequested, emitControlOverdueNotification } from "../domains/notifications";
import { getHeader, parseLimit, escapeCsvCell } from "./helpers";

export function registerControlRoutes(app: Express): void {
  // -------------------------------------------------------------
  // Domain S05 / S07: Phase 4 Hazard, Control & Verification Endpoints
  // -------------------------------------------------------------

  async function loadControl(tx: { q: QueryFn }, controlId: string): Promise<any> {
    const row = (await tx.q("SELECT * FROM intervention WHERE id = $1", [controlId])).rows.find((r: any) => r.id === controlId);
    if (!row) throw new AppError("NOT_FOUND", "Control not found.");
    return row;
  }

  // A control can cycle (CLOSED -> REOPENED -> ... -> CLOSED), so it may hold several receipts and evaluations.
  // Always read the newest one; ties go to the later row.
  function latestRow(rows: any[], timeColumn: string): any | null {
    let best: any = null;
    let bestTime = -Infinity;
    for (const r of rows) {
      const t = r[timeColumn] ? new Date(r[timeColumn]).getTime() : -Infinity;
      if (best === null || t >= bestTime) {
        best = r;
        bestTime = t;
      }
    }
    return best;
  }

  // Verification evidence must be a real RELEASED Plane A cohort result of this tenant, never an arbitrary id
  async function requireReleasedEvidence(tx: any, releaseId: string, label: string): Promise<void> {
    let status: string | null = null;
    try {
      status = (await getReleaseTx(tx, releaseId, "A")).status;
    } catch (err) {
      if (!(err instanceof AppError && err.code === "NOT_FOUND")) throw err;
    }
    if (status !== "RELEASED") {
      throw new AppError("VALIDATION", `${label} must be a RELEASED cohort result for this tenant.`);
    }
  }

  const dayOf = (value: unknown) => new Date(value as string).toISOString().slice(0, 10);

  async function releaseRow(tx: any, releaseId: string): Promise<any> {
    return (await tx.q("SELECT * FROM released_artifact WHERE release_id = $1", [releaseId])).rows[0];
  }

  async function latestCompletedOn(tx: any, controlId: string): Promise<string> {
    const rows = (await tx.q("SELECT * FROM implementation_receipt WHERE intervention_id = $1", [controlId])).rows;
    const completedOn = toDateOnly(latestRow(rows, "recorded_at")?.completed_on);
    if (!completedOn) throw new AppError("CONFLICT", "No implementation receipt found for this control.");
    return completedOn;
  }

  // A before/after pair measures the same metric for the same cohort, on either side of the implementation
  function assertComparable(baseline: any, other: any, label: string): void {
    if (other.metric_id !== baseline.metric_id || Number(other.metric_version) !== Number(baseline.metric_version)) {
      throw new AppError("VALIDATION", `${label} must measure the same metric and version as its baseline.`);
    }
    if (!baseline.cohort_ref || other.cohort_ref !== baseline.cohort_ref) {
      throw new AppError("VALIDATION", `${label} must measure the same cohort as its baseline.`);
    }
  }

  function assertBeforeImplementation(release: any, completedOn: string, label: string): void {
    if (dayOf(release.period_end) > completedOn) {
      throw new AppError("VALIDATION", `${label} must cover a period that ended by the implementation date (${completedOn}).`);
    }
  }

  function assertAfterImplementation(release: any, completedOn: string, label: string): void {
    if (dayOf(release.period_start) < completedOn) {
      throw new AppError("VALIDATION", `${label} must cover a period starting on or after the implementation date (${completedOn}).`);
    }
  }

  async function latestOutcome(tx: any, controlId: string): Promise<string | null> {
    const rows = (await tx.q("SELECT * FROM evaluation WHERE intervention_id = $1", [controlId])).rows;
    return latestRow(rows.filter((e: any) => e.concluded_at), "concluded_at")?.outcome ?? null;
  }

  async function auditControlCommand(
    tx: any,
    actor: Actor,
    purpose: string,
    command: string,
    resourceType: string,
    resourceId: string,
    resourceVersion: number,
    evidenceRefs: string[]
  ): Promise<void> {
    await writeAudit(tx, actor, { purpose, command, resourceType, resourceId, resourceVersion, result: "SUCCESS", evidenceRefs });
  }

  // review_date is a Postgres DATE: node-pg parses it to a local-midnight Date, the memory DB keeps the string.
  function toDateOnly(value: unknown): string | null {
    if (value === null || value === undefined || value === "") return null;
    if (value instanceof Date) {
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
    }
    return String(value).slice(0, 10);
  }

  function toHazardView(hazard: any): any {
    const reviewDate = toDateOnly(hazard.review_date);
    return {
      ...hazard,
      review_date: reviewDate,
      dispositionRationale: hazard.disposition_rationale ?? null,
      residualRisk: hazard.residual_risk ?? null,
      reviewDate
    };
  }

  // Helper to assemble full ControlDetailView
  async function buildControlDetailView(tx: any, control: any, role: string, isOwner: boolean): Promise<ControlDetailView> {
    const aRes = await tx.q("SELECT * FROM approval WHERE intervention_id = $1 ORDER BY approved_at DESC LIMIT 1", [control.id]);
    const latestApproval = aRes.rows[0] || null;

    const rRes = await tx.q("SELECT * FROM implementation_receipt WHERE intervention_id = $1", [control.id]);
    const receipt = latestRow(rRes.rows, "recorded_at");

    const eRes = await tx.q("SELECT * FROM evaluation WHERE intervention_id = $1", [control.id]);
    const evaluation = latestRow(eRes.rows, "created_at");

    const allowedActions = computeAllowedActions(control.state, role, {
      isOwner,
      hasApproval: Boolean(latestApproval && latestApproval.approved_version === control.version),
      hasReceipt: Boolean(receipt),
      hasEvaluation: Boolean(evaluation)
    });

    const materialChanges = [];
    if (latestApproval && latestApproval.approved_version !== control.version) {
      materialChanges.push({
        field: "scope/objective/dueDate",
        from: `version ${latestApproval.approved_version} (${latestApproval.approved_material_hash.slice(0, 8)})`,
        to: `version ${control.version} (${control.material_hash.slice(0, 8)})`
      });
    }

    let requiredGates: Array<"APPROVAL" | "CONSULTATION" | "REVIEW"> = ["APPROVAL", "CONSULTATION"];
    try {
      const polRes = await resolvePolicy(tx, {
        tenantId: control.tenant_id,
        feature: "INTERVENTION_APPROVAL",
        at: new Date()
      });
      if (polRes?.requiredGates && polRes.requiredGates.length > 0) {
        const merged = new Set<"APPROVAL" | "CONSULTATION" | "REVIEW">(polRes.requiredGates);
        merged.add("APPROVAL");
        requiredGates = Array.from(merged);
      }
    } catch {
      // Fallback to default gates if policy packs are not initialized in minimal unit fixtures
    }

    const approvalSatisfied =
      control.state === "APPROVED" ||
      control.state === "IMPLEMENTING" ||
      control.state === "IMPLEMENTED" ||
      control.state === "VERIFYING" ||
      control.state === "CLOSED" ||
      Boolean(latestApproval && latestApproval.approved_version === control.version);

    const applicableGates = requiredGates.map((gate) => ({
      gate,
      satisfied:
        gate === "APPROVAL"
          ? approvalSatisfied
          : gate === "REVIEW"
            ? Boolean(evaluation?.outcome) || control.state === "CLOSED"
            : true
    }));

    return {
      id: control.id,
      tenantId: control.tenant_id,
      hazardId: control.hazard_id,
      causeId: control.cause_id,
      state: control.state,
      version: control.version,
      scope: control.scope,
      objective: control.objective,
      ownerPrincipalId: control.owner_principal_id,
      dueDate: control.due_date,
      verificationPlan: control.verification_plan,
      materialHash: control.material_hash,
      allowedActions,
      applicableGates,
      materialChanges,
      etag: String(control.version),
      approval: latestApproval ? {
        approvedVersion: latestApproval.approved_version,
        approvedMaterialHash: latestApproval.approved_material_hash,
        approverPrincipalId: latestApproval.approver_principal_id,
        approvedAt: latestApproval.approved_at
      } : null,
      receipt: receipt ? {
        kind: receipt.kind,
        completedOn: receipt.completed_on,
        evidenceRefs: receipt.evidence_refs,
        recordedAt: receipt.recorded_at
      } : null,
      evaluation: evaluation ? {
        plan: evaluation.plan,
        outcome: evaluation.outcome,
        reviewerId: evaluation.reviewer_id,
        residualRisk: evaluation.residual_risk,
        concludedAt: evaluation.concluded_at
      } : null
    };
  }

  // Create Hazard from a valid RELEASED cohort result
  app.post("/api/v2/hazards", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.create", { tenantId: who.tenantId }, who.purpose);
      const input = CreateHazardInput.parse(req.body);
      const resolvedReleaseId =
        !isHardenedEnv(loadConfig().appEnv) && input.originatingReleaseId === "rel-baseline-1"
          ? "00000000-0000-4000-a003-000000000001"
          : input.originatingReleaseId;

      const out = await withTenant(who.tenantId, async (tx) => {
        // Evidence check: originating release must exist, be RELEASED, and belong to Plane A for this tenant
        const relRes = await tx.q("SELECT * FROM privacy_release WHERE id = $1 AND tenant_id = $2 AND status = 'RELEASED'", [resolvedReleaseId, who.tenantId]);
        if (!relRes.rowCount || relRes.rowCount === 0) {
          throw new AppError("VALIDATION", "Hazard must point to an approved RELEASED cohort result for this tenant.");
        }
        const relRow = relRes.rows[0];
        if (relRow.plane && relRow.plane !== "A") {
          throw new AppError("FORBIDDEN", "Plane B outcome releases cannot originate a Plane A risk-assurance hazard.");
        }

        const hazardId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO hazard (id, tenant_id, title, owner_principal_id, originating_release_id, disposition, version) VALUES ($1, $2, $3, $4, $5, 'OPEN', 1)",
          [hazardId, who.tenantId, input.title, actor.principalId, resolvedReleaseId]
        );
        await auditControlCommand(tx, actor, who.purpose, "hazard.create", "hazard", hazardId, 1, [
          `hazard/${hazardId}`,
          `release/${resolvedReleaseId}`
        ]);

        return {
          id: hazardId,
          tenantId: who.tenantId,
          title: input.title,
          ownerPrincipalId: actor.principalId,
          originatingReleaseId: resolvedReleaseId,
          disposition: "OPEN",
          version: 1
        };
      });

      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List Hazards with causes and interventions count
  app.get("/api/v2/hazards", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "disposition"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.read", { tenantId: who.tenantId }, who.purpose);
      const filterDisposition = typeof req.query.disposition === "string" ? req.query.disposition : undefined;

      const out = await withTenant(who.tenantId, async (tx) => {
        // Three queries total regardless of hazard count (was 1 + 2 per hazard); counts are tallied in memory.
        const hRes = await tx.q("SELECT * FROM hazard WHERE tenant_id = $1 ORDER BY created_at DESC, id LIMIT $2", [who.tenantId, 500]);
        const hazardRows = hRes.rows.filter((h: any) => !filterDisposition || h.disposition === filterDisposition);
        const causeCounts = new Map<string, number>();
        for (const c of (await tx.q("SELECT hazard_id FROM cause WHERE tenant_id = $1", [who.tenantId])).rows) {
          causeCounts.set(c.hazard_id, (causeCounts.get(c.hazard_id) || 0) + 1);
        }
        const controlCounts = new Map<string, number>();
        for (const i of (await tx.q("SELECT hazard_id FROM intervention WHERE tenant_id = $1", [who.tenantId])).rows) {
          controlCounts.set(i.hazard_id, (controlCounts.get(i.hazard_id) || 0) + 1);
        }
        const list = [];
        for (const h of hazardRows) {
          list.push({
            ...toHazardView(h),
            causesCount: causeCounts.get(h.id) || 0,
            controlsCount: controlCounts.get(h.id) || 0,
            allowedActions: ["propose_cause", "draft_control", "set_disposition", "export_evidence"]
          });
        }
        return list;
      });

      const page = applyCursorPagination(out, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 200, 500),
        getKey: (h: any) => String(h.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Phase 4: Hazard Register CSV Export (released Plane A values & review dates only; zero raw workforce fields or contributor counts)
  app.get("/api/v2/hazards/export.csv", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.read", { tenantId: who.tenantId }, who.purpose);

      const csv = await withTenant(who.tenantId, async (tx) => {
        const hazards = (await tx.q(`SELECT * FROM hazard ORDER BY created_at DESC LIMIT 500`)).rows || [];
        const relRes = await tx.q(`SELECT release_id, status, value, assurance_label FROM released_artifact`);
        const releasedById = new Map<string, any>();
        for (const r of relRes.rows || []) {
          if (String(r.status) === "RELEASED") {
            releasedById.set(String(r.release_id), r);
          }
        }
        const headers = [
          "Hazard ID",
          "Title",
          "Disposition",
          "Residual Risk",
          "Review Date",
          "Release ID",
          "Released Value",
          "Assurance Label",
          "Version"
        ];
        const lines = [headers.join(",")];
        for (const h of hazards) {
          const relId = h.release_id ? String(h.release_id) : "";
          const rel = relId ? releasedById.get(relId) : null;
          const row = [
            escapeCsvCell(String(h.id)),
            escapeCsvCell(String(h.title || "")),
            escapeCsvCell(String(h.disposition || "")),
            escapeCsvCell(String(h.residual_risk || "")),
            escapeCsvCell(toDateOnly(h.review_date) || ""),
            escapeCsvCell(rel ? relId : ""),
            rel && rel.value !== null && rel.value !== undefined ? escapeCsvCell(Number(rel.value)) : "",
            escapeCsvCell(rel ? String(rel.assurance_label || "") : ""),
            escapeCsvCell(Number(h.version ?? 1))
          ];
          lines.push(row.join(","));
        }
        return lines.join("\n") + "\n";
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="abate-hazard-register.csv"`);
      res.status(200).send(csv);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Get Hazard Detail with causes, controls, and release evidence
  app.get("/api/v2/hazards/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.read", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const hazardId = String(req.params.id);

      const out = await withTenant(who.tenantId, async (tx) => {
        const hRes = await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2", [hazardId, who.tenantId]);
        if (!hRes.rowCount || hRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Hazard not found.");
        }
        const hazard = hRes.rows[0];

        const cRes = await tx.q("SELECT * FROM cause WHERE hazard_id = $1", [hazard.id]);
        const iRes = await tx.q("SELECT * FROM intervention WHERE hazard_id = $1", [hazard.id]);
        const controls = await Promise.all(
          iRes.rows.map((ctrl: any) =>
            buildControlDetailView(tx, ctrl, role, ctrl.owner_principal_id === actor.principalId)
          )
        );
        const rel = await getReleaseTx(tx, hazard.originating_release_id);

        return {
          hazard: toHazardView(hazard),
          causes: cRes.rows,
          controls,
          originatingRelease: rel
        };
      });

      if (out.hazard?.version !== undefined) {
        res.setHeader("ETag", `"${out.hazard.version}"`);
      }
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  async function assertApproverAuthorityValid(tx: any, latest: any, tenantId: string): Promise<void> {
    if (!latest) {
      throw new AppError("CONFLICT", "Approval does not match current version. Fresh approval is required.");
    }
    if (latest.revoked_at || (latest.expires_at && new Date(latest.expires_at).getTime() <= Date.now())) {
      throw new AppError("FORBIDDEN", "Approval has been revoked or expired; a fresh approval is required.");
    }
    if (latest.approver_principal_id) {
      const nowIso = new Date().toISOString();
      const pRes = await tx.q(
        `SELECT id, active FROM principal WHERE id = $1 AND tenant_id = $2`,
        [latest.approver_principal_id, tenantId]
      );
      if (pRes.rowCount && pRes.rowCount > 0 && pRes.rows[0].active === false) {
        throw new AppError("FORBIDDEN", "Approver principal is no longer active; fresh approval is required.");
      }
      const mRes = await tx.q(
        `SELECT domain_role FROM effective_membership
         WHERE principal_id = $1 AND valid_from <= $2 AND (valid_to IS NULL OR valid_to > $2)`,
        [latest.approver_principal_id, nowIso]
      );
      const hasPrincipalRecord = Boolean(pRes.rowCount && pRes.rowCount > 0);
      if (mRes.rowCount && mRes.rowCount > 0) {
        const stillAuthorized = mRes.rows.some((m: any) => ["APPROVER", "RISK_OWNER"].includes(String(m.domain_role)));
        if (!stillAuthorized) {
          throw new AppError("FORBIDDEN", "Approver authority changed since approval; fresh approval is required.");
        }
      } else if (hasPrincipalRecord) {
        // Real principal with zero active memberships fails closed
        throw new AppError("FORBIDDEN", "Approver membership ended since approval; fresh approval is required.");
      }
    }
  }

  // Propose Organizational Cause
  app.post("/api/v2/hazards/:id/causes", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.manage", { tenantId: who.tenantId }, who.purpose);
      const hazardId = String(req.params.id);
      const input = ProposeCauseInput.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "cause.propose",
        idempotencyKey,
        requestHash: computeRequestHash({ hazardId, ...input }),
        actor,
        body: async (tx) => {
          const hRes = await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2", [hazardId, who.tenantId]);
          if (!hRes.rowCount || hRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Hazard not found.");
          }

          const causeId = crypto.randomUUID();
          await tx.q(
            "INSERT INTO cause (id, tenant_id, hazard_id, statement, status, version) VALUES ($1, $2, $3, $4, 'PROPOSED', 1)",
            [causeId, who.tenantId, hazardId, input.statement]
          );

          const result = {
            id: causeId,
            hazardId,
            statement: input.statement,
            status: "PROPOSED",
            version: 1
          };
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "cause.propose",
              resourceType: "cause",
              resourceId: causeId,
              resourceVersion: 1,
              result: "SUCCESS",
              evidenceRefs: [`hazard/${hazardId}`, `cause/${causeId}`]
            },
            events: [{
              aggregate: "cause",
              aggregateId: causeId,
              aggregateVersion: 1,
              eventType: "cause.proposed",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`hazard/${hazardId}`, `cause/${causeId}`]
            }]
          };
        }
      });

      res.status(201).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Review Cause (Accepted / Rejected by human)
  app.post("/api/v2/hazards/:id/causes/:causeId/review", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "hazard.manage", { tenantId: who.tenantId }, who.purpose);
      const hazardId = String(req.params.id);
      const causeId = String(req.params.causeId);
      const input = ReviewCauseInput.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "cause.review",
        idempotencyKey,
        requestHash: computeRequestHash({ hazardId, causeId, ...input }),
        actor,
        body: async (tx) => {
          const cRes = await tx.q("SELECT * FROM cause WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [causeId, who.tenantId]);
          const cause = cRes.rows.find((c: any) => c.id === causeId);
          if (!cause || cause.hazard_id !== hazardId) {
            throw new AppError("NOT_FOUND", "Cause not found.");
          }
          if (cause.status !== "PROPOSED") {
            throw new AppError("CONFLICT", `Cause has already been reviewed (status ${cause.status}).`);
          }

          const now = new Date().toISOString();
          const upd = await tx.q(
            "UPDATE cause SET status = $1, reviewed_by = $2, reviewed_at = $3 WHERE id = $4 AND hazard_id = $5 AND tenant_id = $6",
            [input.status, actor.principalId, now, causeId, hazardId, who.tenantId]
          );
          if (!upd.rowCount || upd.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Cause not found.");
          }

          const result = {
            id: causeId,
            status: input.status,
            reviewedBy: actor.principalId,
            reviewedAt: now
          };
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "cause.review",
              resourceType: "cause",
              resourceId: causeId,
              resourceVersion: Number(cause.version || 1),
              result: "SUCCESS",
              evidenceRefs: [`hazard/${hazardId}`, `cause/${causeId}`]
            },
            events: [{
              aggregate: "cause",
              aggregateId: causeId,
              aggregateVersion: Number(cause.version || 1),
              eventType: "cause.reviewed",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`hazard/${hazardId}`, `cause/${causeId}`]
            }]
          };
        }
      });

      res.status(200).json(cmdRes.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List Interventions (Controls) for caller's tenant
  app.get("/api/v2/controls", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "state", "hazardId"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.read", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const limit = parseLimit(req, 100, 500);
      const filterState = typeof req.query.state === "string" && req.query.state.trim() ? req.query.state.trim().toUpperCase() : undefined;
      const filterHazardId = typeof req.query.hazardId === "string" && req.query.hazardId.trim() ? req.query.hazardId.trim() : undefined;
      const items = await withTenant(who.tenantId, async (tx) => {
        const rows = (await tx.q("SELECT * FROM intervention ORDER BY due_date ASC, id ASC")).rows;
        const filtered = rows.filter((r: any) => {
          if (filterState && String(r.state || "").toUpperCase() !== filterState) return false;
          if (filterHazardId && String(r.hazard_id || "") !== filterHazardId) return false;
          return true;
        });
        return await Promise.all(
          filtered.map((r: any) => buildControlDetailView(tx, r, role, r.owner_principal_id === actor.principalId))
        );
      });
      const page = applyCursorPagination(items, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (c: any) => String(c.id)
      });
      const todayIso = new Date().toISOString().slice(0, 10);
      for (const ctrl of page.items) {
        const due = ctrl.dueDate ? String(ctrl.dueDate).slice(0, 10) : "";
        if (due && due < todayIso && ctrl.state !== "CLOSED" && ctrl.state !== "CANCELLED" && ctrl.ownerPrincipalId) {
          void emitControlOverdueNotification({
            tenantId: who.tenantId,
            ownerPrincipalId: String(ctrl.ownerPrincipalId),
            controlId: String(ctrl.id),
            dueDate: due
          });
        }
      }
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Create Intervention (Control) Draft: Requires Hazard + Accepted Cause
  app.post("/api/v2/controls", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.create", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const input = CreateControlInput.parse(req.body);

      const out = await withTenant(who.tenantId, async (tx) => {
        const cRes = await tx.q("SELECT * FROM cause WHERE id = $1 AND tenant_id = $2", [input.causeId, who.tenantId]);
        if (!cRes.rowCount || cRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Cause not found.");
        }
        const cause = cRes.rows[0];
        if (cause.hazard_id !== input.hazardId) {
          throw new AppError("VALIDATION", "Cause does not belong to this hazard.");
        }
        if (cause.status !== "REVIEWED_ACCEPTED") {
          throw new AppError("CONFLICT", "Control requires an accepted organizational cause (hasHazardAndAcceptedCause invariant).");
        }

        const mHash = materialHash({
          hazardId: input.hazardId,
          causeId: input.causeId,
          scope: input.scope,
          objective: input.objective,
          ownerPrincipalId: actor.principalId,
          dueDate: input.dueDate,
          verificationPlan: input.verificationPlan
        });

        const controlId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO intervention (id, tenant_id, hazard_id, cause_id, state, version, scope, objective, owner_principal_id, due_date, verification_plan, material_hash) VALUES ($1, $2, $3, $4, 'PROPOSED', 1, $5, $6, $7, $8, $9, $10)",
          [controlId, who.tenantId, input.hazardId, input.causeId, input.scope, input.objective, actor.principalId, input.dueDate, input.verificationPlan, mHash]
        );
        await auditControlCommand(tx, actor, who.purpose, "control.create", "intervention", controlId, 1, [
          `hazard/${input.hazardId}`,
          `cause/${input.causeId}`,
          `intervention/${controlId}`
        ]);

        const control = await loadControl(tx, controlId);
        return await buildControlDetailView(tx, control, role, true);
      });

      void emitControlApprovalRequested({
        tenantId: who.tenantId,
        controlId: out.id,
        version: Number(out.version || 1),
        fallbackPrincipalId: actor.principalId
      });

      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Get Control Detail
  app.get("/api/v2/controls/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.read", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];
        return await buildControlDetailView(tx, control, role, control.owner_principal_id === actor.principalId);
      });

      res.setHeader("ETag", out.etag);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Edit Control (Material edit resets approval - The "v4 cannot approve v5" rule)
  app.patch("/api/v2/controls/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.create", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const ifMatch = getHeader(req, "if-match");
      const input = UpdateControlInput.parse(req.body);

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const current = iRes.rows[0];

        const cleanIfMatch = ifMatch ? ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "").trim() : "";
        if (!cleanIfMatch || Number(cleanIfMatch) !== current.version) {
          throw new AppError("CONFLICT", `Stale version conflict: Client If-Match (${ifMatch}) does not match current version (${current.version}).`);
        }
        // An edit must not pull a control under verification or already closed back into the approval loop;
        // a closed control goes through reopen first, so the lifecycle and its evidence stay intact.
        if (current.state === "VERIFYING" || current.state === "CLOSED") {
          throw new AppError("CONFLICT", `Cannot edit a control in state ${current.state}. Reopen it first.`);
        }

        const scope = input.scope ?? current.scope;
        const objective = input.objective ?? current.objective;
        const dueDate = input.dueDate ?? current.due_date;
        const verificationPlan = input.verificationPlan ?? current.verification_plan;

        const newHash = materialHash({
          hazardId: current.hazard_id,
          causeId: current.cause_id,
          scope,
          objective,
          ownerPrincipalId: current.owner_principal_id,
          dueDate,
          verificationPlan
        });

        const hasMaterialChanged = newHash !== current.material_hash;
        const targetState = hasMaterialChanged ? "APPROVAL_REQUIRED" : current.state;

        if (hasMaterialChanged) {
          await tx.q(
            "UPDATE intervention SET scope = $1, objective = $2, due_date = $3, verification_plan = $4, material_hash = $5, version = version + 1, state = $6 WHERE id = $7",
            [scope, objective, dueDate, verificationPlan, newHash, targetState, current.id]
          );
        } else {
          await tx.q(
            "UPDATE intervention SET scope = $1, objective = $2, due_date = $3, verification_plan = $4, material_hash = $5, state = $6 WHERE id = $7",
            [scope, objective, dueDate, verificationPlan, newHash, targetState, current.id]
          );
        }

        const updated = await loadControl(tx, current.id);
        await auditControlCommand(tx, actor, who.purpose, hasMaterialChanged ? "control.edit.material" : "control.edit", "intervention", current.id, Number(updated.version), [
          `intervention/${current.id}`
        ]);
        const detail = await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
        return { detail, hasMaterialChanged };
      });

      if (out.hasMaterialChanged) {
        void emitControlApprovalRequested({
          tenantId: who.tenantId,
          controlId: out.detail.id,
          version: Number(out.detail.version || 1),
          fallbackPrincipalId: actor.principalId
        });
      }

      res.setHeader("ETag", out.detail.etag);
      res.status(200).json(out.detail);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Version-Bound Approval (Binds exact version and material hash; idempotent via Idempotency-Key)
  app.post("/api/v2/controls/:id/approve", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.approve", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const ifMatch = getHeader(req, "if-match");
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key") || `auto:${crypto.randomUUID()}`;

      const cmdRes = await runCommand({
        tenantId: who.tenantId,
        operation: "control.approve",
        idempotencyKey,
        requestHash: computeRequestHash({ controlId, ifMatch }),
        actor,
        body: async (tx) => {
          const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
          if (!iRes.rowCount || iRes.rowCount === 0) {
            throw new AppError("NOT_FOUND", "Control not found.");
          }
          const control = iRes.rows[0];

          // Version-bound guard: v4 approval cannot approve v5 (accepts bare "1" or quoted ETag '"1"')
          const cleanIfMatch = ifMatch ? ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "").trim() : "";
          if (!cleanIfMatch || Number(cleanIfMatch) !== control.version) {
            throw new AppError("CONFLICT", `Version mismatch: Approval target version ${ifMatch} does not match current control version ${control.version}.`);
          }

          if (!["APPROVAL_REQUIRED", "PROPOSED", "REOPENED"].includes(control.state)) {
            throw new AppError("CONFLICT", `Cannot approve control in state ${control.state}.`);
          }

          requireSeparationOfDuties(control.owner_principal_id, actor.principalId);

          // Phase 5 Policy Resolution and Decision Envelope binding (fail closed on expired/withdrawn/conflicting packs)
          const polRes = await resolvePolicy(tx, {
            tenantId: who.tenantId,
            feature: "INTERVENTION_APPROVAL",
            at: new Date()
          });
          if (polRes.ambiguous || polRes.restricted.length > 0) {
            throw new AppError(
              "CONFLICT",
              "Approval restricted by jurisdiction policy: bound policy pack is expired, withdrawn, or conflicting."
            );
          }
          const env = await recordDecisionEnvelope(tx, {
            decisionType: "INTERVENTION_APPROVAL",
            resourceId: control.id,
            resolution: polRes
          });

          const approvalId = crypto.randomUUID();
          await tx.q(
            "INSERT INTO approval (id, tenant_id, intervention_id, approved_version, approved_material_hash, approver_principal_id, authority_ref, policy_resolution) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            [approvalId, who.tenantId, control.id, control.version, control.material_hash, actor.principalId, env.id, { gate: "APPROVAL", resolved: true, envelopeId: env.id }]
          );

          await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["APPROVED", control.id]);

          const updated = await loadControl(tx, control.id);
          const result = await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
          return {
            result,
            audit: {
              purpose: who.purpose,
              command: "control.approve",
              resourceType: "intervention",
              resourceId: control.id,
              resourceVersion: Number(control.version),
              result: "SUCCESS",
              evidenceRefs: [`intervention/${control.id}`, `approval/${approvalId}`, `decision_envelope/${env.id}`]
            },
            events: [{
              aggregate: "intervention",
              aggregateId: control.id,
              aggregateVersion: Number(control.version),
              eventType: "control.approved",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`intervention/${control.id}`, `approval/${approvalId}`]
            }]
          };
        }
      });

      const out = cmdRes.body;
      res.setHeader("ETag", out.etag);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Start Implementation (BE-007 transition: APPROVED / SCHEDULED -> IMPLEMENTING)
  app.post("/api/v2/controls/:id/start", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.implement", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const ifMatch = getHeader(req, "if-match");

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];
        if (ifMatch) {
          const cleanIfMatch = ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "").trim();
          if (Number(cleanIfMatch) !== control.version) {
            throw new AppError("CONFLICT", `Stale version conflict: expected version ${control.version}.`);
          }
        }
        if (control.state !== "APPROVED" && control.state !== "SCHEDULED") {
          throw new AppError("CONFLICT", `Cannot start implementation for control in state ${control.state}. Must be APPROVED or SCHEDULED.`);
        }
        const aRes = await tx.q("SELECT * FROM approval WHERE intervention_id = $1 ORDER BY approved_at DESC LIMIT 1", [control.id]);
        const latest = aRes.rows[0];
        if (!latest || latest.approved_version !== control.version || latest.approved_material_hash !== control.material_hash) {
          throw new AppError("CONFLICT", "Approval does not match current version. Fresh approval is required before starting implementation.");
        }
        await assertApproverAuthorityValid(tx, latest, who.tenantId);

        await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["IMPLEMENTING", control.id]);
        await auditControlCommand(tx, actor, who.purpose, "control.start", "intervention", control.id, Number(control.version), [
          `intervention/${control.id}`,
          `approval/${latest.id}`
        ]);
        const updated = await loadControl(tx, control.id);
        return await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
      });

      res.setHeader("ETag", out.etag);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Reopen Closed Control (BE-007 transition: CLOSED -> REOPENED)
  app.post("/api/v2/controls/:id/reopen", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.verify", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const ifMatch = getHeader(req, "if-match");

      const out = await withTenant(who.tenantId, async (tx) => {
        const hazardId = (await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2", [controlId, who.tenantId])).rows[0]?.hazard_id;
        const hazard = hazardId
          ? (await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [hazardId, who.tenantId])).rows[0]
          : null;
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];
        if (ifMatch) {
          const cleanIfMatch = ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "").trim();
          if (Number(cleanIfMatch) !== control.version) {
            throw new AppError("CONFLICT", `Stale version conflict: expected version ${control.version}.`);
          }
        }
        if (control.state !== "CLOSED") {
          throw new AppError("CONFLICT", `Cannot reopen control in state ${control.state}. Must be CLOSED.`);
        }
        await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["REOPENED", control.id]);
        await auditControlCommand(tx, actor, who.purpose, "control.reopen", "intervention", control.id, Number(control.version), [
          `intervention/${control.id}`
        ]);
        if (hazard && ["CONTROLLED", "VERIFIED_CLOSURE"].includes(hazard.disposition)) {
          await tx.q("UPDATE hazard SET disposition = $1, version = version + 1 WHERE id = $2", ["OPEN", hazard.id]);
          await auditControlCommand(tx, actor, who.purpose, "hazard.reopen", "hazard", hazard.id, Number(hazard.version) + 1, [
            `hazard/${hazard.id}`,
            `intervention/${control.id}`
          ]);
        }
        const updated = await loadControl(tx, control.id);
        return await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
      });

      res.setHeader("ETag", out.etag);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Record Implementation Receipt (Real & attributable evidence)
  app.post("/api/v2/controls/:id/implementation", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.implement", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const input = ImplementationReceiptInput.parse(req.body);

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];

        if (control.state !== "APPROVED" && control.state !== "IMPLEMENTING") {
          throw new AppError("CONFLICT", `Cannot record implementation for control in state ${control.state}. Must be APPROVED.`);
        }

        // Verify that current approval matches current version and authority is still valid (Phase 4 Step 4)
        const aRes = await tx.q("SELECT * FROM approval WHERE intervention_id = $1 ORDER BY approved_at DESC LIMIT 1", [control.id]);
        const latest = aRes.rows[0];
        if (!latest || latest.approved_version !== control.version || latest.approved_material_hash !== control.material_hash) {
          throw new AppError("CONFLICT", "Approval does not match current version. Stale or missing approval.");
        }
        await assertApproverAuthorityValid(tx, latest, who.tenantId);

        const receiptId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO implementation_receipt (id, tenant_id, intervention_id, intervention_version, kind, recorded_by, completed_on, evidence_refs) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
          [receiptId, who.tenantId, control.id, control.version, input.kind, actor.principalId, input.completedOn, JSON.stringify(input.evidenceRefs ?? [])]
        );

        await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["IMPLEMENTED", control.id]);
        await auditControlCommand(tx, actor, who.purpose, "control.implementation.record", "intervention", control.id, Number(control.version), [
          `intervention/${control.id}`,
          `implementation_receipt/${receiptId}`
        ]);

        const updated = await loadControl(tx, control.id);
        return await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
      });

      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Pin Verification Plan (Pinned BEFORE results exist)
  app.post("/api/v2/controls/:id/verification/pin", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.verify", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const input = PinVerificationPlanInput.parse(req.body);

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];

        // IMPLEMENTED -> VERIFYING only: pinning from APPROVED would verify a control that was never implemented
        if (control.state !== "IMPLEMENTED") {
          throw new AppError("CONFLICT", `Control must be IMPLEMENTED before pinning verification plan (current state ${control.state}).`);
        }
        await requireReleasedEvidence(tx, input.baselineReleaseId, "Baseline release");
        const completedOn = await latestCompletedOn(tx, control.id);
        const baseline = await releaseRow(tx, input.baselineReleaseId);
        assertBeforeImplementation(baseline, completedOn, "Baseline release");
        if (input.postReleaseId) {
          if (input.postReleaseId === input.baselineReleaseId) {
            throw new AppError("VALIDATION", "Post-period release must differ from the baseline release.");
          }
          await requireReleasedEvidence(tx, input.postReleaseId, "Post-period release");
          const post = await releaseRow(tx, input.postReleaseId);
          assertComparable(baseline, post, "Post-period release");
          assertAfterImplementation(post, completedOn, "Post-period release");
        }
        for (const id of input.adjacentReleaseIds ?? []) {
          await requireReleasedEvidence(tx, id, "Adjacent baseline release");
          const adjacent = await releaseRow(tx, id);
          if (adjacent.cohort_ref === baseline.cohort_ref) {
            throw new AppError("VALIDATION", "An adjacent cohort must differ from the cohort being verified.");
          }
          assertBeforeImplementation(adjacent, completedOn, "Adjacent baseline release");
        }

        const evalId = crypto.randomUUID();
        await tx.q(
          "INSERT INTO evaluation (id, tenant_id, intervention_id, plan, baseline_release_id, post_release_id, adjacent_release_ids, series_break) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
          [
            evalId,
            who.tenantId,
            control.id,
            JSON.stringify(input),
            input.baselineReleaseId,
            input.postReleaseId || null,
            JSON.stringify(input.adjacentReleaseIds ?? []),
            input.seriesBreak
          ]
        );

        await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["VERIFYING", control.id]);
        await auditControlCommand(tx, actor, who.purpose, "control.verification.pin", "intervention", control.id, Number(control.version), [
          `intervention/${control.id}`,
          `evaluation/${evalId}`,
          `release/${input.baselineReleaseId}`
        ]);

        const updated = await loadControl(tx, control.id);
        return await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
      });

      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Conclude Verification: Named reviewer concludes with outcome and residual risk
  app.post("/api/v2/controls/:id/verification/conclude", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "control.verify", { tenantId: who.tenantId }, who.purpose);
      const role = who.role || actor.memberships[0]?.domain_role || "RISK_OWNER";
      const controlId = String(req.params.id);
      const input = ConcludeVerificationInput.parse(req.body);

      const out = await withTenant(who.tenantId, async (tx) => {
        const iRes = await tx.q("SELECT * FROM intervention WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [controlId, who.tenantId]);
        if (!iRes.rowCount || iRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Control not found.");
        }
        const control = iRes.rows[0];

        if (control.state !== "VERIFYING") {
          throw new AppError("CONFLICT", "Control must be in VERIFYING state to conclude.");
        }

        const eRes = await tx.q("SELECT * FROM evaluation WHERE intervention_id = $1", [control.id]);
        // After a reopen the control holds the earlier, already concluded evaluation too: conclude the open one
        const evaluation = latestRow(eRes.rows.filter((e: any) => !e.concluded_at), "created_at");
        if (!evaluation) {
          throw new AppError("CONFLICT", "No verification plan found. Must pin plan before concluding.");
        }
        // A pinned result binds only while it stands: once corrected data makes it stale, its replacement may be used
        const pinned = evaluation.post_release_id;
        const pinnedStands = pinned ? (await getReleaseTx(tx, pinned)).status === "RELEASED" : false;
        if (pinnedStands && input.postReleaseId && input.postReleaseId !== pinned) {
          throw new AppError("CONFLICT", "The post-period release was pinned in the verification plan and cannot be replaced.");
        }
        const effectivePostReleaseId = input.postReleaseId || pinned || null;
        // INCONCLUSIVE claims nothing, so evidence that no longer stands must not keep the control open
        const judging = input.outcome !== "INCONCLUSIVE";
        const completedOn = await latestCompletedOn(tx, control.id);
        const baseline = await releaseRow(tx, evaluation.baseline_release_id);
        if (effectivePostReleaseId && (judging || input.postReleaseId)) {
          // The baseline is not post-period evidence; reusing it would "verify" a control against its own starting point
          if (effectivePostReleaseId === evaluation.baseline_release_id) {
            throw new AppError("VALIDATION", "Post-period release must differ from the baseline release.");
          }
          await requireReleasedEvidence(tx, effectivePostReleaseId, "Post-period release");
          const post = await releaseRow(tx, effectivePostReleaseId);
          assertComparable(baseline, post, "Post-period release");
          assertAfterImplementation(post, completedOn, "Post-period release");
        }
        const planObj = typeof evaluation.plan === "string"
          ? (() => { try { return JSON.parse(evaluation.plan); } catch { return {}; } })()
          : (evaluation.plan || {});
        const adjacentIds: string[] = Array.isArray(evaluation.adjacent_release_ids)
          ? evaluation.adjacent_release_ids
          : (typeof evaluation.adjacent_release_ids === "string"
            ? (() => { try { return JSON.parse(evaluation.adjacent_release_ids); } catch { return []; } })()
            : []);

        const adjacentPostIds = input.adjacentPostReleaseIds ?? [];
        const adjacentPosts: any[] = [];
        for (const id of adjacentPostIds) {
          await requireReleasedEvidence(tx, id, "Adjacent post-period release");
          const post = await releaseRow(tx, id);
          assertAfterImplementation(post, completedOn, "Adjacent post-period release");
          adjacentPosts.push(post);
        }

        // Transfer of risk is a change: each adjacent cohort's post-period result against its own pinned baseline
        const level = async (id: string) => {
          const artifact = await getReleaseTx(tx, id);
          const value = artifact.status === "RELEASED" && artifact.value !== null && artifact.value !== undefined ? Number(artifact.value) : null;
          return { status: artifact.status, value };
        };
        let transferOfRisk = false;
        let adjacentUnmeasured = false;
        const matched = new Set<any>();
        for (const id of judging ? adjacentIds : []) {
          const adjacentBaseline = await releaseRow(tx, id);
          const post = adjacentPosts.find((p) => p.cohort_ref === adjacentBaseline.cohort_ref);
          if (post) {
            assertComparable(adjacentBaseline, post, "Adjacent post-period release");
            matched.add(post);
          }
          const before = await level(id);
          if (!post || before.value === null) {
            adjacentUnmeasured = true;
            continue;
          }
          transferOfRisk ||= worsens(
            planObj.direction || "DECREASE",
            { baseline: before, post: await level(post.release_id) },
            typeof planObj.adjacentTolerance === "number" ? planObj.adjacentTolerance : 5.0
          );
        }
        if (judging && matched.size !== adjacentPosts.length) {
          throw new AppError("VALIDATION", "Each adjacent post-period release must belong to an adjacent cohort pinned in the plan.");
        }
        if (adjacentUnmeasured && input.outcome === "EFFECTIVE") {
          throw new AppError("CONFLICT", "Each adjacent cohort in the plan needs a comparable post-period result before closing as EFFECTIVE.");
        }

        assertVerificationConcludable({
          outcome: input.outcome,
          postReleaseId: effectivePostReleaseId,
          seriesBreak: Boolean(evaluation.series_break),
          transferOfRisk
        });

        const now = new Date().toISOString();
        await tx.q(
          "UPDATE evaluation SET outcome = $1, reviewer_id = $2, residual_risk = $3, post_release_id = $4, concluded_at = $5, adjacent_post_release_ids = $7 WHERE id = $6",
          [input.outcome, actor.principalId, input.residualRisk, effectivePostReleaseId, now, evaluation.id, JSON.stringify(adjacentPostIds)]
        );

        await tx.q("UPDATE intervention SET state = $1 WHERE id = $2", ["CLOSED", control.id]);
        await auditControlCommand(tx, actor, who.purpose, "control.verification.conclude", "intervention", control.id, Number(control.version), [
          `intervention/${control.id}`,
          `evaluation/${evaluation.id}`,
          ...(effectivePostReleaseId ? [`release/${effectivePostReleaseId}`] : []),
          ...adjacentPostIds.map((id) => `release/${id}`)
        ]);

        const updated = await loadControl(tx, control.id);
        return await buildControlDetailView(tx, updated, role, updated.owner_principal_id === actor.principalId);
      });

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Set Hazard Disposition (requires explicit APPROVAL_ROLES authority: RISK_OWNER or APPROVER)
  app.post("/api/v2/hazards/:id/disposition", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const role = who.role || actor.memberships[0]?.domain_role || "";
      if (role !== "APPROVER" && role !== "RISK_OWNER") {
        throw new AppError("FORBIDDEN", "Actor lacks approval authority to set hazard disposition (requires RISK_OWNER or APPROVER).");
      }
      authorize(actor, "hazard.disposition", { tenantId: who.tenantId }, who.purpose);
      const hazardId = String(req.params.id);
      const input = SetDispositionInput.parse(req.body);

      const ifMatch = getHeader(req, "if-match");
      const out = await withTenant(who.tenantId, async (tx) => {
        const hRes = await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [hazardId, who.tenantId]);
        if (!hRes.rowCount || hRes.rowCount === 0) {
          throw new AppError("NOT_FOUND", "Hazard not found.");
        }
        const currentHazard = hRes.rows[0];
        if (ifMatch) {
          const cleanMatch = ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "");
          if (cleanMatch !== String(currentHazard.version)) {
            throw new AppError("CONFLICT", `Stale hazard version conflict: expected version ${currentHazard.version}. Reload and retry.`);
          }
        }

        if (input.disposition === "CONTROLLED" || input.disposition === "VERIFIED_CLOSURE") {
          const controls = (await tx.q(
            `SELECT id, state FROM intervention
             WHERE hazard_id = $1 AND tenant_id = $2
             FOR UPDATE`,
            [hazardId, who.tenantId]
          )).rows;
          // Verified closure needs a control found EFFECTIVE; CONTROLLED needs one that was not found to fail
          const outcomes: Array<string | null> = [];
          for (const control of controls.filter((x: any) => x.state === "CLOSED")) {
            outcomes.push(await latestOutcome(tx, control.id));
          }
          if (input.disposition === "VERIFIED_CLOSURE" && !outcomes.includes("EFFECTIVE")) {
            throw new AppError("CONFLICT", "VERIFIED_CLOSURE requires a CLOSED control on this hazard verified as EFFECTIVE.");
          }
          if (!outcomes.some((outcome) => outcome !== "NOT_EFFECTIVE")) {
            throw new AppError("CONFLICT", "CONTROLLED requires a CLOSED control on this hazard that was not found NOT_EFFECTIVE.");
          }
          const inProgress = controls.find((control: any) => !["CLOSED", "CANCELLED", "SUPERSEDED"].includes(control.state));
          if (inProgress) {
            throw new AppError("CONFLICT", "CONTROLLED and VERIFIED_CLOSURE are blocked while a control is still in progress.");
          }
        }

        await tx.q(
          `UPDATE hazard
           SET disposition = $1,
               disposition_rationale = $2,
               residual_risk = $3,
               review_date = $4,
               version = version + 1
           WHERE id = $5 AND tenant_id = $6`,
          [input.disposition, input.rationale, input.residualRisk, input.reviewDate, hazardId, who.tenantId]
        );

        const updated = (await tx.q("SELECT * FROM hazard WHERE id = $1 AND tenant_id = $2", [hazardId, who.tenantId])).rows[0];
        await auditControlCommand(tx, actor, who.purpose, "hazard.disposition", "hazard", hazardId, Number(updated?.version ?? 1), [
          `hazard/${hazardId}`
        ]);
        return toHazardView(updated);
      });

      if (out?.version !== undefined) {
        res.setHeader("ETag", `"${out.version}"`);
      }
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Evidence Package Export
  app.post("/api/v2/hazards/:id/evidence-package", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const hazardId = String(req.params.id);

      const out = await withTenant(who.tenantId, async (tx) => {
        const pkg = await exportEvidencePackage(tx, hazardId, actor.principalId);
        await auditControlCommand(tx, actor, who.purpose, "evidence.export", "hazard", hazardId, Number(pkg.manifest.items[0].version), [
          `evidence_package/${pkg.manifest.packageId}`,
          `hazard/${hazardId}`
        ]);
        return pkg;
      });

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

}
