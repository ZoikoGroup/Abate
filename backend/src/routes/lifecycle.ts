// backend/src/routes/lifecycle.ts
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { toErrorResponse, AppError } from "../platform/errors";
import { runCommand, computeRequestHash } from "../platform/command";
import { authenticate, resolveActor, authorize } from "../domains/tenant/auth";
import { writeAudit, type Actor } from "../platform/command";
import { withTenant } from "../platform/db/with-tenant";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import { RightsRequestInputSchema, CorrectionInputSchema, AcknowledgeCorrectionInputSchema } from "../contracts/governance";
import {
  SetRetentionClassInput,
  PlaceLegalHoldInput,
  ReleaseLegalHoldInput,
  RunRetentionInput
} from "../contracts/retention";
import {
  getJurisdictionCoverage,
  listJurisdictionPackVersions,
  getRetentionState,
  previewRetention,
  setRetentionClass,
  placeLegalHold,
  releaseLegalHold,
  runRetention,
  canTenantFeature,
  loadTenantEntitlements,
  resolvePolicy,
  issuePackage,
  getEvidencePackage,
  verifyStoredEvidencePackage,
  requestErasure,
  recordCorrection,
  acknowledgeCorrection
} from "../domains/lifecycle";
import {
  createTenantExportInTx,
  enqueueTenantExportInTx,
  executeQueuedTenantExport,
  listTenantExportsInTx,
  getTenantExportInTx,
  mintSignedExportDownloadLink,
  readSignedExportBundle,
  type TenantExportType
} from "../domains/lifecycle/export-jobs";
import { getHeader, parseAt, parseLimit } from "./helpers";

export function registerLifecycleRoutes(app: Express): void {
  // -------------------------------------------------------------
  // Phase 5 (B5): Jurisdiction Packs, Retention & Legal Hold
  // -------------------------------------------------------------


  // Jurisdiction pack in effect for the tenant at a point in time (defaults to now)
  app.get("/api/v2/jurisdiction/coverage", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const at = parseAt(req.query.at);
      const coverage = await getJurisdictionCoverage({ who, actor, ...(at ? { at } : {}) });
      res.status(200).json(coverage);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // All published versions of the tenant's pack (effective-dated history)
  app.get("/api/v2/jurisdiction/pack-versions", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      res.status(200).json(await listJurisdictionPackVersions({ who, actor }));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Retention classes, legal holds, run receipts and tombstone digests
  app.get("/api/v2/retention", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      res.status(200).json(await getRetentionState({ who, actor }));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Dry run: what a retention run would do now, without writing
  app.get("/api/v2/retention/preview", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const { dataCategory } = RunRetentionInput.parse({ dataCategory: req.query.dataCategory ?? "WORK_FACT" });
      res.status(200).json(await previewRetention({ who, actor, dataCategory }));
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/retention/classes", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await setRetentionClass({
        who,
        actor,
        input: SetRetentionClassInput.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/retention/runs", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const { dataCategory } = RunRetentionInput.parse(req.body);
      const result = await runRetention({
        who,
        actor,
        dataCategory,
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post(["/api/v2/legal-holds", "/api/v2/lifecycle/holds"], async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await placeLegalHold({
        who,
        actor,
        input: PlaceLegalHoldInput.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post(["/api/v2/legal-holds/:id/release", "/api/v2/lifecycle/holds/:id/release"], async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await releaseLegalHold({
        who,
        actor,
        holdId: String(req.params.id),
        input: ReleaseLegalHoldInput.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });


  // -------------------------------------------------------------

  // Commercial Entitlements for Tenant
  app.get("/api/v2/entitlements", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "entitlements.read");
      const entitlements = await withTenant(who.tenantId, async (tx) => loadTenantEntitlements(tx));
      res.status(200).json({
        tenantId: who.tenantId,
        entitlements
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Dual-gate Policy & Entitlement Resolution
  app.get("/api/v2/policy/resolution", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "policy.read");
      const feature = String(req.query.feature || "INTERVENTION_APPROVAL");

      const out = await withTenant(who.tenantId, async (tx) => {
        return await canTenantFeature(tx, { feature, at: new Date() });
      });

      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Issue Content-Addressed Evidence Package
  const IssueEvidencePackageInput = z.object({
    hazardId: z.string().uuid().optional(),
    hazardIds: z.array(z.string().uuid()).optional(),
    releaseIds: z.array(z.string().uuid()).optional(),
    controlIds: z.array(z.string().uuid()).optional(),
    subject: z.string().min(1).max(200).optional(),
    classification: z.enum(["RESTRICTED", "CONFIDENTIAL", "PUBLIC"]).optional(),
    supersedesId: z.string().uuid().nullable().optional()
  }).strict();

  app.post("/api/v2/evidence-packages", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const input = IssueEvidencePackageInput.parse(req.body ?? {});

      const out = await withTenant(who.tenantId, async (tx) => {
        let hazardId = input.hazardId || input.hazardIds?.[0];
        if (!hazardId) {
          const hRes = await tx.q("SELECT * FROM hazard WHERE tenant_id = $1", [who.tenantId]);
          const prRes = await tx.q("SELECT id, status FROM privacy_release WHERE tenant_id = $1", [who.tenantId]);
          const releaseStatus = new Map<string, string>(
            prRes.rows.map((r: any) => [String(r.id), String(r.status)])
          );
          const freshHazard = hRes.rows.find((h: any) => {
            if (!h.originating_release_id) return true;
            const st = releaseStatus.get(String(h.originating_release_id));
            return !st || st === "RELEASED";
          });
          hazardId = freshHazard?.id || hRes.rows[0]?.id;
        }
        if (!hazardId) {
          throw new AppError("NOT_FOUND", "No hazard available to generate evidence package.");
        }
        const issued = await issuePackage(tx, {
          hazardId,
          // evidence_package.issuer_principal_id is a uuid: the resolved principal, never the token's subject string
          issuerPrincipalId: actor.principalId,
          classification: input.classification,
          supersedesId: input.supersedesId ?? null
        });
        await writeAudit(tx, actor, {
          purpose: who.purpose,
          command: "evidence_package.issue",
          resourceType: "evidence_package",
          resourceId: issued.id,
          resourceVersion: 1,
          result: "SUCCESS",
          evidenceRefs: [`evidence_package/${issued.id}`, `hazard/${hazardId}`, `sha256:${issued.manifestHash}`]
        });
        return issued;
      });

      res.status(201).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List Evidence Packages
  app.get("/api/v2/evidence-packages", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "state"]);
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "evidence_package.read");
      const filterState = typeof req.query.state === "string" ? req.query.state : undefined;
      const rows = await withTenant(who.tenantId, async (tx) => {
        const result = await tx.q(`SELECT * FROM evidence_package WHERE tenant_id = $1 ORDER BY issued_at DESC LIMIT 500`, [who.tenantId]);
        return result.rows.filter((p: any) => !filterState || p.state === filterState);
      });
      const page = applyCursorPagination(rows, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 100, 500),
        getKey: (p: any) => String(p.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Get Evidence Package by ID
  app.get("/api/v2/evidence-packages/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "evidence_package.read");
      const out = await withTenant(who.tenantId, async (tx) => {
        return await getEvidencePackage(tx, String(req.params.id));
      });
      if (!out) {
        throw new AppError("NOT_FOUND", "Evidence package not found.");
      }
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Verify Evidence Package Objects & Manifest Against Active ObjectStore (POST per Phase 5 §5 + GET alias)
  const handleVerifyEvidencePackage = async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "evidence_package.read");
      const out = await withTenant(who.tenantId, async (tx) => {
        return await verifyStoredEvidencePackage(tx, String(req.params.id));
      });
      if (!out) {
        throw new AppError("NOT_FOUND", "Evidence package not found.");
      }
      res.status(200).json({
        ...out,
        valid: out.verified,
        itemsVerified: out.verifiedItems
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  };
  app.get("/api/v2/evidence-packages/:id/verify", handleVerifyEvidencePackage);
  app.post("/api/v2/evidence-packages/:id/verify", handleVerifyEvidencePackage);

  // List Late Corrections for Tenant
  app.get("/api/v2/corrections", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      authorize(await resolveActor(who.tenantId, who.subject, new Date(), who.role), "evidence_package.read");
      const rows = await withTenant(who.tenantId, async (tx) => {
        const q = await tx.q("SELECT * FROM correction ORDER BY recorded_at DESC", []);
        return q.rows.map((r: any) => ({
          id: r.id,
          tenantId: r.tenant_id,
          connectionId: r.connection_id,
          sourceRecordId: r.source_record_id,
          revision: Number(r.revision || 1),
          affectedStart: r.affected_start,
          affectedEnd: r.affected_end,
          impactedReleases: typeof r.impacted_releases === "string" ? JSON.parse(r.impacted_releases) : (r.impacted_releases ?? []),
          impactedPackages: typeof r.impacted_packages === "string" ? JSON.parse(r.impacted_packages) : (r.impacted_packages ?? []),
          status: r.status,
          recordedAt: r.recorded_at,
          acknowledgedBy: r.acknowledged_by ?? null,
          acknowledgedAt: r.acknowledged_at ?? null,
          reviewerNotes: r.reviewer_notes ?? null
        }));
      });
      res.status(200).json({ items: rows });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Ingest Targeted Source Correction (Marking Downstream Releases STALE)
  app.post("/api/v2/corrections/ingest", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await recordCorrection({
        who,
        actor,
        input: CorrectionInputSchema.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Acknowledge Correction
  app.post("/api/v2/corrections/:id/acknowledge", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await acknowledgeCorrection({
        who,
        actor,
        correctionId: String(req.params.id),
        input: AcknowledgeCorrectionInputSchema.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Subject Rights Request History (GDPR Art 17 Erasure receipts; zero raw subject identifiers)
  app.get("/api/v2/lifecycle/rights-requests", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "retention.read", { tenantId: who.tenantId }, who.purpose);
      const rows = await withTenant(who.tenantId, async (tx) => {
        const qRes = await tx.q(
          `SELECT id, status, deleted_count, held_exceptions, requested_at, completed_at
           FROM rights_request
           ORDER BY requested_at DESC
           LIMIT 200`
        );
        return (qRes.rows || []).map((r: any) => ({
          id: String(r.id),
          status: String(r.status),
          deletedCount: Number(r.deleted_count ?? 0),
          heldExceptions: Number(r.held_exceptions ?? 0),
          requestedAt: r.requested_at,
          completedAt: r.completed_at ?? null
        }));
      });
      res.status(200).json(rows);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Subject Rights Request (GDPR Art 17 Erasure)
  app.post("/api/v2/lifecycle/rights-requests", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const result = await requestErasure({
        who,
        actor,
        input: RightsRequestInputSchema.parse(req.body),
        idempotencyKey: getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key")
      });
      res.status(result.status).json(result.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Item 6: Tenant Data Exports (Content-Addressed + Short-Lived Signed Links)
  // -------------------------------------------------------------
  const CreateExportBody = z
    .object({
      exportType: z.enum(["AUDIT_LOG", "EVIDENCE_PACKAGE"]),
      packageId: z.string().uuid().optional(),
      async: z.boolean().optional()
    })
    .strict();

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // An audit export is the audit log itself, so creating, listing and downloading one needs the right to read it
  const authorizeExportType = (actor: Actor, exportType: string, purpose?: string) => {
    if (exportType === "AUDIT_LOG") authorize(actor, "tenant.audit.read", { tenantId: actor.tenantId }, purpose);
  };
  const mayReadExport = (actor: Actor, exportType: string, purpose?: string) => {
    try {
      authorizeExportType(actor, exportType, purpose);
      return true;
    } catch {
      return false;
    }
  };

  app.post("/api/v2/exports", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key");
      if (!idempotencyKey) {
        throw new AppError("VALIDATION", "Missing required Idempotency-Key header.");
      }
      const input = CreateExportBody.parse(req.body);
      authorizeExportType(actor, input.exportType, who.purpose);

      const cmd = await runCommand({
        tenantId: who.tenantId,
        operation: "tenant.export.create",
        idempotencyKey,
        requestHash: computeRequestHash(input),
        actor,
        body: async (tx) => {
          const artifact = input.async
            ? await enqueueTenantExportInTx(tx, {
                tenantId: who.tenantId,
                requestedBy: actor.principalId,
                exportType: input.exportType,
                packageId: input.packageId
              })
            : await createTenantExportInTx(tx, {
                tenantId: who.tenantId,
                requestedBy: actor.principalId,
                exportType: input.exportType,
                packageId: input.packageId
              });
          return {
            result: artifact,
            audit: {
              purpose: who.purpose,
              command: "tenant.export.create",
              resourceType: "tenant_export_artifact",
              resourceId: artifact.id,
              resourceVersion: 1,
              result: "SUCCESS" as const,
              evidenceRefs: artifact.sha256 ? [`export:${artifact.id}`, `sha256:${artifact.sha256}`] : [`export:${artifact.id}`, `job:${artifact.jobId}`]
            },
            events: []
          };
        }
      });

      if (input.async && cmd.body?.state === "QUEUED") {
        const queuedId = String(cmd.body.id);
        setImmediate(() => {
          void executeQueuedTenantExport(who.tenantId, queuedId).catch(() => undefined);
        });
        res.status(202).json(cmd.body);
        return;
      }

      res.status(201).json(cmd.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/exports", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "exportType"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const limit = parseLimit(req, 50, 200);
      const typeRaw = typeof req.query.exportType === "string" ? req.query.exportType.trim().toUpperCase() : "";
      if (typeRaw && typeRaw !== "AUDIT_LOG" && typeRaw !== "EVIDENCE_PACKAGE") {
        throw new AppError("VALIDATION", "Query parameter 'exportType' must be 'AUDIT_LOG' or 'EVIDENCE_PACKAGE'.");
      }
      const rows = await withTenant(who.tenantId, async (tx) =>
        listTenantExportsInTx(tx, who.tenantId, (typeRaw || undefined) as TenantExportType | undefined)
      );
      const page = applyCursorPagination(rows.filter((r) => mayReadExport(actor, r.exportType, who.purpose)), {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (r) => r.id
      });
      setPaginationHeaders(res, page);
      res.status(200).json({ items: page.items, nextCursor: page.nextCursor, hasMore: page.hasMore });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/exports/:id/download-link", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const exportId = String(req.params.id);
      if (!UUID_RE.test(exportId)) {
        throw new AppError("NOT_FOUND", "Export artifact not found.");
      }

      const link = await withTenant(who.tenantId, async (tx) => {
        const artifact = await getTenantExportInTx(tx, who.tenantId, exportId);
        if (!artifact) {
          throw new AppError("NOT_FOUND", "Export artifact not found.");
        }
        authorizeExportType(actor, artifact.exportType, who.purpose);
        if (artifact.state !== "COMPLETED" || !artifact.sha256) {
          throw new AppError("CONFLICT", `Export artifact is in state ${artifact.state} and not ready for download.`);
        }
        return mintSignedExportDownloadLink(artifact, 300);
      });
      res.status(200).json(link);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/exports/:id/download", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["token"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      authorize(actor, "evidence.export", { tenantId: who.tenantId }, who.purpose);
      const exportId = String(req.params.id);
      if (!UUID_RE.test(exportId)) {
        throw new AppError("NOT_FOUND", "Export artifact not found.");
      }
      const signedToken = typeof req.query.token === "string" ? req.query.token : "";
      if (!signedToken) {
        throw new AppError("FORBIDDEN", "Signed download token is required.");
      }

      const { artifact, bytes } = await withTenant(who.tenantId, async (tx) => {
        const found = await getTenantExportInTx(tx, who.tenantId, exportId);
        if (!found) {
          throw new AppError("NOT_FOUND", "Export artifact not found.");
        }
        authorizeExportType(actor, found.exportType, who.purpose);
        const buf = await readSignedExportBundle(found, who.tenantId, signedToken);
        return { artifact: found, bytes: buf };
      });

      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="abate-${artifact.exportType.toLowerCase()}-${artifact.id.slice(0, 8)}.json"`);
      res.setHeader("X-Content-SHA256", artifact.sha256);
      res.status(200).send(bytes);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

}
