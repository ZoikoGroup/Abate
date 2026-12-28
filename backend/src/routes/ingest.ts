// backend/src/routes/ingest.ts
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { loadConfig } from "../platform/config";
import { toErrorResponse, AppError } from "../platform/errors";
import { ZoikoTimeBatchV1, CalendarCadenceBatchV1, CreateConnectionInput, SourceAdapterName } from "../contracts";
import { authenticate, resolveActor } from "../domains/tenant/auth";
import {
  ingestBatch,
  listSourceContracts,
  listConnections,
  getConnection,
  registerConnection,
  setConnectionState,
  startConnectionBackfill,
  getConnectionBackfillProgress,
  rotateConnectionCredentials,
  listReceipts,
  listWorkFacts,
  type ConnectionState
} from "../domains/ingest";
import { verifyConnectorWebhookRequest } from "../domains/ingest/webhook-auth";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import { emitStaleConnectorNotification } from "../domains/notifications";
import { getHeader, parseLimit } from "./helpers";

export function registerIngestRoutes(app: Express): void {
  // -------------------------------------------------------------
  // Domain S02 / S03: Phase 2 Ingestion & Work-State Ledger Endpoints
  // -------------------------------------------------------------

  async function handleConnectorBatchRequest(
    req: Request,
    res: Response,
    schema: typeof ZoikoTimeBatchV1 | typeof CalendarCadenceBatchV1,
    connectorSource: SourceAdapterName
  ) {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const runtimeCfg = loadConfig();
      const sigHeader = getHeader(req, "x-abate-signature");
      const tsHeader = getHeader(req, "x-abate-timestamp");
      const nonceHeader = getHeader(req, "x-abate-nonce");
      if (runtimeCfg.connectorWebhookSecret || sigHeader || tsHeader) {
        verifyConnectorWebhookRequest({
          secret: runtimeCfg.connectorWebhookSecret,
          signatureHeader: sigHeader,
          timestampHeader: tsHeader,
          nonceHeader,
          body: req.body
        });
      }

      // Strict schema parse: unknown or prohibited top-level fields rejected immediately
      const batch = schema.parse(req.body);
      const idempotencyKey = getHeader(req, "idempotency-key") || batch.batchId;
      const out = await ingestBatch({
        who,
        actor,
        batch,
        idempotencyKey,
        connectorSource
      });

      res.status(out.status).json(out.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  }

  async function handleConnectionStateRequest(
    req: Request,
    res: Response,
    newState: ConnectionState | "RESUME_AUTO"
  ) {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const connectionId = String(req.params.id);

      const ifMatch = getHeader(req, "if-match");

      const out = await setConnectionState({
        who,
        actor,
        connectionId,
        newState,
        idempotencyKey: getHeader(req, "idempotency-key") || undefined,
        expectedState: ifMatch ? ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "") : undefined
      });
      if (out.body?.state) {
        res.setHeader("ETag", `"${out.body.state}"`);
      }
      res.status(out.status).json(out.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  }

  // Ingest ZoikoTime batch (Strict allowlist, natural batchId idempotency, returns safe counts)
  app.post("/api/v2/connectors/zoikotime/batches", (req: Request, res: Response) => {
    return handleConnectorBatchRequest(req, res, ZoikoTimeBatchV1, "ZoikoTime");
  });

  // Ingest CalendarCadence batch (Strict allowlist; rejects meeting subjects, attendees, descriptions)
  app.post("/api/v2/connectors/calendar-cadence/batches", (req: Request, res: Response) => {
    return handleConnectorBatchRequest(req, res, CalendarCadenceBatchV1, "CalendarCadence");
  });

  // List approved Source Contracts for tenant
  app.get("/api/v2/source-contracts", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const contracts = await listSourceContracts({ who, actor });
      const page = applyCursorPagination(contracts, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 100, 500),
        getKey: (c: any) => String(c.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Register new idempotent Source Connection bound to an active contract
  app.post("/api/v2/connections", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const idempotencyKey = getHeader(req, "idempotency-key");
      if (!idempotencyKey) {
        throw new AppError("VALIDATION", "Missing mandatory Idempotency-Key header.");
      }
      const input = CreateConnectionInput.parse(req.body);
      const out = await registerConnection({ who, actor, input, idempotencyKey });
      res.status(out.status).json(out.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // List Connections for tenant (includes freshness & health derivation)
  app.get("/api/v2/connections", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "state", "source"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const stateFilter = typeof req.query.state === "string" ? req.query.state.trim().toUpperCase() : "";
      const sourceFilter = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "";

      const conns = await listConnections({ who, actor });
      for (const c of conns as any[]) {
        if (String(c.state || "").toUpperCase() === "ACTIVE" && String(c.health || "").toUpperCase() === "STALE") {
          void emitStaleConnectorNotification({
            tenantId: who.tenantId,
            connectionId: String(c.id),
            source: String(c.source || "connector"),
            fallbackPrincipalId: actor.principalId
          });
        }
      }
      const filtered = conns.filter((c: any) => {
        if (stateFilter && String(c.state || "").toUpperCase() !== stateFilter) return false;
        if (sourceFilter && String(c.source || "").toLowerCase() !== sourceFilter) return false;
        return true;
      });
      const page = applyCursorPagination(filtered, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 100, 500),
        getKey: (c: any) => String(c.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/connections/:id", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const conn = await getConnection({ who, actor, connectionId: String(req.params.id) });
      if (conn?.state) {
        res.setHeader("ETag", `"${conn.state}"`);
      }
      res.status(200).json(conn);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Connection state transitions:
  // Reversible: PAUSED, SUSPENDED, RESUMED / ACTIVE.
  // Terminal: DISCONNECTED (and legacy /revoke -> REVOKED).
  app.post("/api/v2/connections/:id/pause", (req: Request, res: Response) => {
    return handleConnectionStateRequest(req, res, "PAUSED");
  });

  app.post("/api/v2/connections/:id/suspend", (req: Request, res: Response) => {
    return handleConnectionStateRequest(req, res, "SUSPENDED");
  });

  app.post("/api/v2/connections/:id/resume", (req: Request, res: Response) => {
    return handleConnectionStateRequest(req, res, "RESUME_AUTO");
  });

  app.post("/api/v2/connections/:id/disconnect", (req: Request, res: Response) => {
    return handleConnectionStateRequest(req, res, "DISCONNECTED");
  });

  app.post("/api/v2/connections/:id/revoke", (req: Request, res: Response) => {
    return handleConnectionStateRequest(req, res, "REVOKED");
  });

  const BackfillBody = z.object({
    windowStart: z.string().min(10).max(40),
    windowEnd: z.string().min(10).max(40)
  }).strict();

  app.post("/api/v2/connections/:id/backfill", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const input = BackfillBody.parse(req.body ?? {});
      const out = await startConnectionBackfill({
        who,
        actor,
        connectionId: String(req.params.id),
        windowStart: input.windowStart,
        windowEnd: input.windowEnd,
        idempotencyKey: getHeader(req, "idempotency-key") || undefined
      });
      res.status(202).json(out.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/connections/:id/backfill/:jobId", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const progress = await getConnectionBackfillProgress({
        who,
        actor,
        connectionId: String(req.params.id),
        jobId: String(req.params.jobId)
      });
      res.status(200).json(progress);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  const RotateCredentialsBody = z.object({
    reason: z.string().min(3).max(120).optional()
  }).strict();

  app.post("/api/v2/connections/:id/rotate-credentials", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const input = RotateCredentialsBody.parse(req.body ?? {});
      const out = await rotateConnectionCredentials({
        who,
        actor,
        connectionId: String(req.params.id),
        reason: input.reason,
        idempotencyKey: getHeader(req, "idempotency-key") || undefined
      });
      res.status(200).json(out.body);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Ingest Receipts (Traceable receipts with counts only, NEVER rejected payloads)
  app.get("/api/v2/receipts", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "connectionId"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const connFilter = typeof req.query.connectionId === "string" ? req.query.connectionId.trim() : "";

      const receipts = await listReceipts({ who, actor, limit: 1000, connectionId: connFilter || undefined });
      const filtered = connFilter ? receipts.filter((r: any) => String(r.connection_id || r.connectionId || "") === connFilter) : receipts;
      const page = applyCursorPagination(filtered, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit: parseLimit(req, 200, 1000),
        getKey: (r: any) => String(r.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // Work Fact Revisions (Pseudonymized ledger facts)
  app.get("/api/v2/work-facts", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "kind", "connectionId"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

      const limit = parseLimit(req, 200, 1000);
      const filterKind = typeof req.query.kind === "string" ? req.query.kind : undefined;
      const filterConnectionId = typeof req.query.connectionId === "string" ? req.query.connectionId : undefined;
      const facts = await listWorkFacts({ who, actor, limit: 1000, connectionId: filterConnectionId, kind: filterKind });
      const filtered = facts.filter((f: any) => {
        if (filterKind && f.kind !== filterKind) return false;
        if (filterConnectionId && f.connection_id !== filterConnectionId) return false;
        return true;
      });
      const page = applyCursorPagination(filtered, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (f: any) => String(f.id)
      });
      setPaginationHeaders(res, page);
      res.status(200).json(page.items);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  // -------------------------------------------------------------
  // Domain S04 / S06: Phase 3 Measurement & Privacy Release Endpoints
}
