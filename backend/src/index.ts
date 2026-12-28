// backend/src/index.ts
import fs from "node:fs";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import compression from "compression";
import { z } from "zod";
import { loadConfig, isHardenedEnv } from "./platform/config";
import { getObjectStore } from "./platform/object-store";
import { readCookieFromHeader, SESSION_COOKIE_NAME } from "./platform/oidc";
import { recordPrivacyOutcome, renderPrometheusMetrics } from "./platform/monitoring";
import { toErrorResponse, AppError } from "./platform/errors";
import { runCommand, computeRequestHash } from "./platform/command";
import { authenticateSupport } from "./domains/support";
import { openApiSpec, CreateOrganizationBody, SemanticQueryV1 } from "./contracts";
import { GOLDEN_01 } from "./fixtures/golden01";
import { authenticate, resolveActor, authorize } from "./domains/tenant/auth";
import { createOrganization, getOrganization, listOrganizations, getTenant } from "./domains/tenant/commands";
import { rateLimitMiddleware } from "./platform/rate-limit";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "./platform/pagination";
import { compileRelease, getRelease, createMetricDefinitionDraft, approveMetricDefinition } from "./domains/privacy";
import { resolveTenantSectorProfile, setTenantSectorSetting, describeSectorScope, getSectorMapping, isSectorPackEnabledForTenants } from "./domains/lifecycle";
import { SECTOR_KEY_PATTERN } from "./domains/lifecycle/sector-pack";
import { telemetry, telemetryMiddleware, classifyRoute } from "./platform/telemetry";
import { buildSloReport } from "./platform/slo";
import { withTenant, isPostgresRequired } from "./platform/db/with-tenant";
import { collectLiveOperationalState, readLiveWorkerMetrics } from "./worker/live-metrics";
import { drainOnce } from "./worker/outbox-publisher";
import { seedTwoTenants } from "./fixtures/seed";
import { getHeader, parseLimit, parseOptionalIsoTimestamp, checkPgHealthSafe, escapeCsvCell } from "./routes/helpers";
import { registerAuthRoutes } from "./routes/auth";
import { registerRegistrationRoutes } from "./routes/registration";
import { registerIngestRoutes } from "./routes/ingest";
import { registerControlRoutes } from "./routes/control";
import { registerLifecycleRoutes } from "./routes/lifecycle";
import { registerOpsRoutes } from "./routes/ops";
import { registerAdminRoutes } from "./routes/admin";
import { registerTenantAdminRoutes } from "./routes/tenant-admin";
import { registerAiActionRoutes } from "./routes/ai-actions";
import { registerPlanesRoutes } from "./routes/planes";
import { registerSectorWorkRoutes } from "./routes/sector-work";
import { registerNotificationRoutes } from "./routes/notifications";
import { registerEmailWebhookRoutes } from "./routes/webhooks-email";

const cfg = loadConfig();
const app = express();

// B8: per-request id, latency and status for SLOs (route templates only, no content)
app.use(telemetryMiddleware);

app.disable("x-powered-by");
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// Per-tenant, per-actor, and per-IP rate limiting with stricter tiers for AI, exports, and ingestion (G-18 / T-15).
app.use(rateLimitMiddleware);

// Pilot structured JSON request logging (B8-safe: routeClass only, zero tenant IDs/PII)
app.use((req: Request, res: Response, next: NextFunction) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const runtimeCfg = loadConfig();
    if (!runtimeCfg.structuredLogs) return;
    const durationMs = Math.round((Number(process.hrtime.bigint() - started) / 1e6) * 100) / 100;
    console.log(JSON.stringify({
      level: res.statusCode >= 500 ? "error" : "info",
      at: new Date().toISOString(),
      requestId: res.locals.requestId || null,
      method: req.method,
      routeClass: classifyRoute(req.method, req.route?.path ? `${req.baseUrl || ""}${req.route.path}` : req.path),
      status: res.statusCode,
      durationMs
    }));
  });
  next();
});

app.use(cors({
  origin: cfg.clientUrl,
  credentials: true,
  exposedHeaders: ["ETag", "X-Next-Cursor", "X-Has-More", "X-Request-Id", "Retry-After"]
}));

app.use(compression());
// Security & anti-cache headers (Completion Plan Section 6 & 7.1)
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  if (req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  next();
});
// A schema-max ingest batch (1000 items) is larger than express's 100kb default
app.use(express.json({ limit: "2mb" }));

// Translate HttpOnly abate_session cookies into internal CookieSession credentials for tenant routes.
// Client-supplied CookieSession headers are stripped first, and /api/v2/ops/* never consumes tenant cookies.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("CookieSession ")) {
    delete req.headers.authorization;
  }
  if (!req.headers.authorization && !req.path.startsWith("/api/v2/ops/") && !req.path.startsWith("/api/v2/admin/") && req.headers.cookie) {
    const cookieToken = readCookieFromHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken) {
      const runtimeCfg = loadConfig();
      if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
        const origin = getHeader(req, "origin");
        if (origin && origin !== runtimeCfg.clientUrl && isHardenedEnv(runtimeCfg.appEnv)) {
          return toErrorResponse(new AppError("FORBIDDEN", "Cross-origin state mutation refused."), res);
        }
      }
      req.headers.authorization = `CookieSession ${cookieToken}`;
    }
  }
  next();
});

// Initialize fixtures for development environment
if (cfg.appEnv === "local" || cfg.appEnv === "test") {
  seedTwoTenants({ clock: new Date(cfg.fixedClock) }).catch(err => {
    console.warn("[Init] Local fixture seeding notice:", err.message);
  });
}


// -------------------------------------------------------------
// Health and Metadata Endpoints
// -------------------------------------------------------------

app.get("/api/health", async (_req: Request, res: Response) => {
  const runtimeCfg = loadConfig();
  const store = getObjectStore(runtimeCfg);
  const [objectStoreHealth, pgOk] = await Promise.all([store.health(), checkPgHealthSafe()]);
  const workerMetrics = await readLiveWorkerMetrics(pgOk);
  const pgRequired = isPostgresRequired() || isHardenedEnv(runtimeCfg.appEnv);
  const storeRequired = runtimeCfg.objectStoreMode === "s3" || isHardenedEnv(runtimeCfg.appEnv);
  const overallOk = (!pgRequired || pgOk) && (!storeRequired || objectStoreHealth.ok) && objectStoreHealth.ok;

  res.status(overallOk ? 200 : 503).json({
    status: overallOk ? "ok" : "degraded",
    app: "Zoiko Abate",
    version: "1.0.0",
    environment: runtimeCfg.appEnv,
    database: {
      mode: pgOk ? "postgres" : "memory",
      required: pgRequired,
      ok: pgOk
    },
    objectStore: {
      mode: store.mode,
      ok: objectStoreHealth.ok,
      detail: objectStoreHealth.detail
    },
    worker: {
      state: workerMetrics.state,
      queueDepth: workerMetrics.queueDepth,
      totalDeadLetters: workerMetrics.totalDeadLetters,
      outboxPrunedTotal: workerMetrics.outboxPrunedTotal ?? 0
    },
    timestamp: new Date().toISOString(),
    constitutionalBoundaries: {
      individualScoring: "PROHIBITED",
      surveillanceMining: "PROHIBITED",
      clinicalDependency: "PROHIBITED",
      privacyGate: "CLASS_B_C_MIN_10_CONTRIBUTORS",
      planeSeparation: "PLANE_B_CANNOT_MUTATE_PLANE_A",
      supportModel: "ZERO_IMPERSONATION_SIGNED_DIAGNOSTICS"
    }
  });
});

// Compares in constant time; hashing first keeps the comparison length-independent
function bearerMatchesSecret(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !secret) return false;
  const given = createHash("sha256").update(authHeader, "utf8").digest();
  const expected = createHash("sha256").update(`Bearer ${secret}`, "utf8").digest();
  return timingSafeEqual(given, expected);
}

// B8-safe Prometheus metrics endpoint (zero tenant IDs, subjects, or PII)
app.get("/metrics", async (req: Request, res: Response) => {
  try {
    const runtimeCfg = loadConfig();
    const authHeader = getHeader(req, "authorization");
    if (runtimeCfg.metricsAuthToken) {
      if (!bearerMatchesSecret(authHeader, runtimeCfg.metricsAuthToken)) {
        await authenticateSupport(authHeader);
      }
    } else if (isHardenedEnv(runtimeCfg.appEnv)) {
      await authenticateSupport(authHeader);
    }

    const { workerMetrics, deps } = await collectLiveOperationalState(runtimeCfg);
    const text = renderPrometheusMetrics({
      sloReport: buildSloReport(telemetry.snapshot()),
      workerMetrics,
      deps
    });
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.status(200).send(text);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

app.get("/api/info", (_req: Request, res: Response) => {
  res.status(200).json({
    app: "Zoiko Abate",
    version: "1.0.0",
    description: "Organizational work-design and psychosocial-risk infrastructure.",
    architecture: {
      framework: "TypeScript / Node.js Modular Monolith",
      databaseRoles: "Separate abate_migrator and restricted abate_app (NOSUPERUSER, NOBYPASSRLS)",
      isolation: "PostgreSQL Forced Row-Level Security with transaction-local context",
      reliability: "Single command pipeline with Idempotency, Append-Only Audit, and Outbox"
    },
    domains: {
      S01: "Tenant, access, organization (Active)",
      S02_S03: "Ingestion / work-state ledger",
      S04_S06: "Measurement / Privacy Release",
      S05_S07: "Hazards / interventions",
      S08_S09: "Bounded AI / action execution",
      S10: "Governance and evidence",
      S11_S12: "Commercial / lifecycle (jurisdiction packs, retention, legal hold)"
    }
  });
});

// Canonical Contract Registry (OpenAPI 3.1)
// The spec is static: serialize once instead of on every request
const openApiBody = JSON.stringify(openApiSpec);
app.get("/api/v2/contracts/openapi.json", (_req: Request, res: Response) => {
  res.status(200).type("application/json").send(openApiBody);
});
app.get("/api/openapi.json", (_req: Request, res: Response) => {
  res.status(200).type("application/json").send(openApiBody);
});

// Self-hosted, zero-CDN API Contract Explorer (100% CSP script-src 'self' clean & air-gapped)
function escapeDocHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const swaggerRowsHtml = Object.entries(openApiSpec.paths || {})
  .flatMap(([routePath, ops]) =>
    Object.entries((ops as Record<string, any>) || {})
      .filter(([m]) => ["get", "post", "put", "patch", "delete"].includes(m.toLowerCase()))
      .map(([m, op]) => {
        const method = m.toUpperCase();
        const tag = escapeDocHtml(String(op?.tags?.[0] || "General"));
        const summary = escapeDocHtml(String(op?.summary || ""));
        return `<tr><td><span class="method m-${method.toLowerCase()}">${method}</span></td><td><code>/api/v2${escapeDocHtml(routePath)}</code></td><td>${tag}</td><td>${summary}</td></tr>`;
      })
  )
  .join("\n");

const swaggerHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Zoiko Abate API Contract Explorer (OpenAPI 3.1)</title>
  <style>
    body { margin: 0; padding: 0; background: #FAFAFA; color: #1E293B; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .abate-header { background: linear-gradient(135deg, #1E1B4B 0%, #312E81 100%); color: #FFFFFF; padding: 1rem 2rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.75rem; }
    .abate-title { font-size: 1.15rem; font-weight: 700; display: flex; align-items: center; gap: 0.5rem; }
    .abate-badge { background: #E26D5A; color: #FFF; font-size: 0.7rem; padding: 0.2rem 0.5rem; border-radius: 4px; font-weight: 600; }
    main { max-width: 1200px; margin: 1.5rem auto; padding: 0 1.5rem 2rem; }
    .actions { display: flex; gap: 0.75rem; margin-bottom: 1rem; flex-wrap: wrap; }
    .actions a { background: #312E81; color: #FFF; text-decoration: none; padding: 0.45rem 0.85rem; border-radius: 6px; font-size: 0.85rem; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; background: #FFF; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden; }
    th, td { text-align: left; padding: 0.6rem 0.85rem; border-bottom: 1px solid #E2E8F0; font-size: 0.875rem; }
    th { background: #F8FAFC; font-weight: 700; }
    .method { display: inline-block; padding: 0.15rem 0.45rem; border-radius: 4px; font-weight: 700; font-size: 0.72rem; color: #FFF; }
    .m-get { background: #059669; } .m-post { background: #4F46E5; } .m-put, .m-patch { background: #D97706; } .m-delete { background: #DC2626; }
  </style>
</head>
<body>
  <header class="abate-header">
    <div class="abate-title">
      <span>ZOIKO ABATE</span>
      <span class="abate-badge">CANONICAL CONTRACT REGISTRY</span>
    </div>
    <div style="font-size: 0.8rem; opacity: 0.9;">
      OpenAPI 3.1 &bull; Self-Hosted Zero-CDN Reference &bull; Specification ZAB-ENG-001
    </div>
  </header>
  <main>
    <div class="actions">
      <a href="/api/openapi.json">Download /api/openapi.json</a>
      <a href="/api/v2/contracts/openapi.json">Canonical /api/v2/contracts/openapi.json</a>
      <a href="/app/help">Open In-App Glossary &amp; API Reference</a>
    </div>
    <table>
      <thead><tr><th>Method</th><th>Endpoint</th><th>Domain</th><th>Summary</th></tr></thead>
      <tbody>${swaggerRowsHtml}</tbody>
    </table>
  </main>
</body>
</html>`;

app.get(["/docs", "/swagger", "/api-docs"], (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.status(200).send(swaggerHtml);
});

// ZAB-WEB-URL-001 Section 17: Technical, Discovery, Security & Canonical Redirect Routes
app.get("/platform/overview", (_req: Request, res: Response) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.redirect(301, "/platform");
});

app.get("/robots.txt", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  res.status(200).send([
    "User-agent: *",
    "Allow: /",
    "Disallow: /app/",
    "Disallow: /auth/",
    "Disallow: /invite/",
    "Disallow: /accept-invite",
    "Disallow: /select-tenant",
    "Disallow: /login",
    "Disallow: /forgot-password",
    "Disallow: /reset-password",
    "Disallow: /participate",
    "Disallow: /api/",
    "Disallow: /docs",
    "Disallow: /swagger",
    "Disallow: /api-docs",
    "Disallow: /metrics",
    "Disallow: /demo",
    "Disallow: /pricing",
    "Sitemap: https://zoikoabate.com/sitemap.xml",
    ""
  ].join("\n"));
});

app.get("/.well-known/security.txt", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  res.status(200).send([
    "Contact: mailto:security@zoikoabate.com",
    "Contact: https://zoikoabate.com/security/disclosure",
    "Policy: https://zoikoabate.com/security/disclosure",
    "Canonical: https://zoikoabate.com/.well-known/security.txt",
    "Preferred-Languages: en",
    "Expires: 2027-12-31T23:59:59.000Z",
    ""
  ].join("\n"));
});

app.get("/sitemap.xml", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  const candidates = [
    path.resolve(__dirname, "../../frontend/public/sitemap.xml"),
    path.resolve(process.cwd(), "frontend/public/sitemap.xml"),
    path.resolve(process.cwd(), "../frontend/public/sitemap.xml")
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return res.status(200).send(fs.readFileSync(p, "utf8"));
    }
  }
  return res.status(200).send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://zoikoabate.com/</loc></url>\n  <url><loc>https://zoikoabate.com/platform</loc></url>\n</urlset>\n`
  );
});


registerAuthRoutes(app);

// -------------------------------------------------------------

// List active tenants for workspace switching (Guide §D.1)
app.get("/api/v2/tenants", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    if (cfg.appEnv !== "local" && cfg.appEnv !== "test") {
      // Only the caller's own tenant: the fixture list below names a second tenant and its cohort size
      const own = await getTenant({ who, actor });
      return res.status(200).json({ items: [{ id: own.id, tenantId: own.id, name: own.name, region: own.region, state: "ACTIVE" }] });
    }
    const items = [
      {
        id: GOLDEN_01.tenantA.id,
        tenantId: GOLDEN_01.tenantA.id,
        name: GOLDEN_01.tenantA.name,
        region: GOLDEN_01.tenantA.region,
        state: "ACTIVE",
        cohortSize: GOLDEN_01.tenantA.cohortSize
      },
      {
        id: GOLDEN_01.tenantB.id,
        tenantId: GOLDEN_01.tenantB.id,
        name: GOLDEN_01.tenantB.name,
        region: GOLDEN_01.tenantB.region,
        state: "ACTIVE",
        cohortSize: GOLDEN_01.tenantB.cohortSize
      }
    ];
    res.status(200).json({ items });
  } catch (err) {
    toErrorResponse(err, res);
  }
});

app.get("/api/v2/tenants/current", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    const tenant = await getTenant({ who, actor });
    res.status(200).json(tenant);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Active Sector Profile & Vocabulary for the caller's tenant (Sector-Neutral Core Contract)
app.get("/api/v2/tenant/sector-profile", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    const profile = await withTenant(who.tenantId, async (tx) => resolveTenantSectorProfile(tx, who.tenantId));
    res.status(200).json(profile);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

const SetTenantSectorProfileBody = z.object({
  // Validated against the sector pack registry in setTenantSectorSetting.
  sectorKey: z.string().regex(SECTOR_KEY_PATTERN, "sectorKey must be an upper-case sector key such as LEGAL."),
  packKey: z.string().min(2).max(120)
}).strict();

app.put("/api/v2/tenant/sector-profile", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key");
    if (!idempotencyKey) {
      throw new AppError("VALIDATION", "Header 'Idempotency-Key' is required for all state-changing commands.", undefined, undefined, ["Idempotency-Key"]);
    }
    const input = SetTenantSectorProfileBody.parse(req.body);
    authorize(actor, "tenant.sector_profile.set", undefined, who.purpose);
    const candidatePack = getSectorMapping(input.sectorKey);
    if (candidatePack && !isSectorPackEnabledForTenants(candidatePack)) {
      throw new AppError(
        "FORBIDDEN",
        `Sector pack '${input.sectorKey}' is '${candidatePack.status.toLowerCase()}' (preview, not enabled) and cannot be enabled for tenant use.`
      );
    }
    const result = await runCommand({
      tenantId: who.tenantId,
      operation: "tenant.sector_profile.set",
      idempotencyKey,
      requestHash: computeRequestHash(input),
      actor,
      body: async (tx) => {
        await setTenantSectorSetting(tx, {
          tenantId: who.tenantId,
          sectorKey: input.sectorKey,
          packKey: input.packKey,
          updatedBy: actor.principalId
        });
        const profile = await resolveTenantSectorProfile(tx, who.tenantId);
        return {
          result: profile,
          audit: {
            purpose: who.purpose,
            command: "tenant.sector_profile.set",
            resourceType: "tenant_sector_setting",
            resourceId: who.tenantId,
            result: "SUCCESS" as const,
            evidenceRefs: [`sector_pack/${input.packKey}`]
          },
          events: [{
            aggregate: "tenant_sector_setting",
            aggregateId: who.tenantId,
            aggregateVersion: 1,
            eventType: "tenant.sector_profile.updated",
            schemaVersion: "v1.0",
            purpose: who.purpose,
            refs: [`sector_pack/${input.packKey}`]
          }]
        };
      }
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Inspect single tenant profile with strict boundary enforcement
app.get("/api/v2/tenants/:id", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    if (req.params.id !== who.tenantId) {
      throw new AppError("FORBIDDEN", "Tenant boundary violation: access to foreign tenant profile is prohibited.");
    }
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    const tenant = await getTenant({ who, actor });
    res.status(200).json(tenant);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Create organization (Thin route handler: authenticate -> resolve -> parse Zod -> check idempotency-key -> command)
app.post("/api/v2/organizations", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

    // Strict schema validation: rejects unknown or prohibited fields immediately
    const body = CreateOrganizationBody.parse(req.body);

    const idempotencyKey = getHeader(req, "idempotency-key") || getHeader(req, "x-idempotency-key");
    if (!idempotencyKey) {
      throw new AppError(
        "VALIDATION",
        "Header 'Idempotency-Key' is required for all state-changing commands.",
        undefined,
        undefined,
        ["Idempotency-Key"]
      );
    }

    const result = await createOrganization({
      who,
      actor,
      body,
      idempotencyKey
    });

    res.status(result.status).json(result.body);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

app.get("/api/v2/organizations", async (req: Request, res: Response) => {
  try {
    validateAllowedQueryParams(req, ["limit", "cursor"]);
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

    const orgs = await listOrganizations({ who, actor });
    const page = applyCursorPagination(orgs, {
      cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
      limit: parseLimit(req, 200, 500),
      getKey: (o: any) => String(o.id)
    });
    setPaginationHeaders(res, page);
    res.status(200).json(page.items);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

app.get("/api/v2/organizations/:id", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    const orgId = String(req.params.id);

    const org = await getOrganization({ who, actor, orgId });
    res.status(200).json(org);
  } catch (err) {
    // Safe error response: foreign tenant and non-existent yield identical 404 NOT_FOUND
    toErrorResponse(err, res);
  }
});

// Audit events query for caller's tenant
app.get("/api/v2/audit-events", async (req: Request, res: Response) => {
  try {
    validateAllowedQueryParams(req, ["limit", "cursor", "command", "resourceType", "actor", "from", "to", "result"]);
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "tenant.audit.read", { tenantId: who.tenantId }, who.purpose);

    // RLS scopes the audit trail to the authenticated tenant
    const auditLimit = parseLimit(req, 200, 1000);
    const filterCommand = typeof req.query.command === "string" && req.query.command.trim() ? req.query.command.trim().toLowerCase() : undefined;
    const filterResourceType = typeof req.query.resourceType === "string" && req.query.resourceType.trim() ? req.query.resourceType.trim().toLowerCase() : undefined;
    const filterActor = typeof req.query.actor === "string" && req.query.actor.trim() ? req.query.actor.trim().toLowerCase() : undefined;
    const filterResult = typeof req.query.result === "string" && req.query.result.trim() ? req.query.result.trim().toUpperCase() : undefined;
    const fromTs = parseOptionalIsoTimestamp(req.query.from, "from");
    const toTs = parseOptionalIsoTimestamp(req.query.to, "to");
    if (fromTs !== null && toTs !== null && fromTs > toTs) {
      throw new AppError("VALIDATION", "Query parameter 'from' must not be after 'to'.");
    }

    const rawEvents = await withTenant(who.tenantId, async (tx) =>
      (await tx.q(`SELECT * FROM audit_event ORDER BY occurred_at DESC, id DESC LIMIT 1000`)).rows
    );
    const filtered = rawEvents.filter((e: any) => {
      if (filterCommand && String(e.command || "").toLowerCase() !== filterCommand) return false;
      if (filterResourceType && String(e.resource_type || "").toLowerCase() !== filterResourceType) return false;
      if (filterActor && !String(e.actor_id || "").toLowerCase().includes(filterActor)) return false;
      if (filterResult && String(e.result || "").toUpperCase() !== filterResult) return false;
      if (fromTs !== null || toTs !== null) {
        const ts = Date.parse(e.occurred_at);
        if (fromTs !== null && (!Number.isFinite(ts) || ts < fromTs)) return false;
        if (toTs !== null && (!Number.isFinite(ts) || ts > toTs)) return false;
      }
      return true;
    });
    const page = applyCursorPagination(filtered, {
      cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
      limit: auditLimit,
      getKey: (e: any) => String(e.id)
    });
    setPaginationHeaders(res, page);
    res.status(200).json(page.items);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Worker Outbox Drainage Endpoint
app.post("/api/v2/outbox/drain", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "outbox.drain", { tenantId: who.tenantId }, who.purpose);
    const report = await drainOnce();
    res.status(200).json({
      status: "ok",
      report,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    toErrorResponse(err, res);
  }
});


registerIngestRoutes(app);

// -------------------------------------------------------------

// Metric definitions list
app.get("/api/v2/metrics/definitions", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "release.read", { tenantId: who.tenantId }, who.purpose);
    let rawDefs: any[] = await withTenant(who.tenantId, async (tx) => (await tx.q("SELECT * FROM metric_definition")).rows);
    if (rawDefs.length === 0) {
      rawDefs = [{
        id: "BOUNDARY_INTRUSION_SHARE",
        metric_id: "BOUNDARY_INTRUSION_SHARE",
        name: "Boundary Intrusion Share",
        hazard_domain: "Working Time Quality & Rest Deficits",
        version: 1,
        formula_id: "boundaryIntrusionShare",
        contributor_floor: 10,
        min_window_days: 28,
        approved_at: new Date().toISOString()
      }];
    }
    const defs = rawDefs.map(d => {
      const defObj = typeof d.definition === "string"
        ? (() => { try { return JSON.parse(d.definition); } catch { return {}; } })()
        : (d.definition && typeof d.definition === "object" ? d.definition : {});
      const metricId = String(d.id || d.metric_id || defObj.id || defObj.metricId || "BOUNDARY_INTRUSION_SHARE").trim();
      const metricName = String(d.name || defObj.name || metricId || "Boundary Intrusion Share").trim();
      return {
        id: metricId || "BOUNDARY_INTRUSION_SHARE",
        version: Number(d.version || defObj.version || 1),
        name: metricName || "Boundary Intrusion Share",
        hazard_domain: String(d.hazard_domain || defObj.hazardDomain || defObj.hazard_domain || "Working Time Quality & Rest Deficits"),
        formula_id: String(d.formula_id || defObj.formulaId || defObj.formula_id || "boundaryIntrusionShare"),
        contributor_floor: Number(d.contributor_floor || defObj.contributorFloor || defObj.contributor_floor || 10),
        min_window_days: Number(d.min_window_days || defObj.minWindowDays || defObj.min_window_days || 28),
        created_at: String(d.approved_at || defObj.createdAt || new Date().toISOString())
      };
    }).filter(d => Boolean(d.id && d.name));
    res.status(200).json(defs);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Request cohort result for a semantic query (Compiler Gate: n>=10, window>=28d, overlap/residual differencing)
app.post("/api/v2/releases/query", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "release.query", { tenantId: who.tenantId }, who.purpose);

    // Validate top-level & query fields strictly so unknown/prohibited fields are rejected (400 VALIDATION)
    const bodyObj = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const allowedQueryKeys = new Set(["metricId", "metricVersion", "cohortRef", "periodStart", "periodEnd", "releaseClass"]);
    const isWrapped = Object.prototype.hasOwnProperty.call(bodyObj, "query");
    if (isWrapped) {
      const unknownTop = Object.keys(bodyObj).filter((k) => k !== "query" && k !== "customCohortMembers");
      if (unknownTop.length > 0) {
        throw new AppError("VALIDATION", `The request failed validation on field(s): ${unknownTop.join(", ")}.`, undefined, undefined, unknownTop);
      }
      if (!bodyObj.query || typeof bodyObj.query !== "object" || Array.isArray(bodyObj.query)) {
        throw new AppError("VALIDATION", "Field 'query' must be an object.", undefined, undefined, ["query"]);
      }
      const unknownNested = Object.keys(bodyObj.query).filter((k) => !allowedQueryKeys.has(k));
      if (unknownNested.length > 0) {
        throw new AppError("VALIDATION", `The request failed validation on field(s): ${unknownNested.join(", ")}.`, undefined, undefined, unknownNested);
      }
    } else {
      const unknownFlat = Object.keys(bodyObj).filter((k) => !allowedQueryKeys.has(k) && k !== "customCohortMembers");
      if (unknownFlat.length > 0) {
        throw new AppError("VALIDATION", `The request failed validation on field(s): ${unknownFlat.join(", ")}.`, undefined, undefined, unknownFlat);
      }
    }

    // Extract query and optional custom cohort members (used by Reconstruction Lab)
    const rawQuery = isWrapped ? bodyObj.query : bodyObj;
    const runtimeCfg = loadConfig();
    // Caller-supplied cohorts bypass the n>=10 privacy floor, so they are a Reconstruction Lab feature for local/test only
    const customCohortMembers = (runtimeCfg.appEnv === "local" || runtimeCfg.appEnv === "test")
      && Array.isArray(bodyObj.customCohortMembers)
      ? bodyObj.customCohortMembers
      : undefined;

    // Validate using strict SemanticQueryV1 schema
    const normDate = (d: any, fallback: string) => {
      const val = d || fallback;
      return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val) ? `${val}T00:00:00.000Z` : val;
    };
    const query = SemanticQueryV1.parse({
      metricId: rawQuery.metricId || "BOUNDARY_INTRUSION_SHARE",
      metricVersion: Number(rawQuery.metricVersion) || 1,
      cohortRef: rawQuery.cohortRef || "org:00000000-0000-4000-a001-000000000001",
      periodStart: normDate(rawQuery.periodStart, "2026-03-02T00:00:00.000Z"),
      periodEnd: normDate(rawQuery.periodEnd, "2026-03-30T00:00:00.000Z"),
      releaseClass: rawQuery.releaseClass || "CLASS_B"
    });

    // The compiler implements one formula; any other name would publish that same number under a false label
    if (query.metricId !== "BOUNDARY_INTRUSION_SHARE" || query.metricVersion !== 1) {
      throw new AppError("VALIDATION", "The request failed validation on field(s): metricId.", undefined, undefined, ["metricId"]);
    }

    const out = await compileRelease(who.tenantId, query, customCohortMembers);

    // Playbook mandate: Identical body shape for every suppression reason (FLOOR, OVERLAP, RESIDUAL, QUALITY)
    if (out.status === "RELEASED" && out.releaseId) {
      recordPrivacyOutcome("RELEASED");
      const release = await getRelease(actor, out.releaseId);
      res.status(200).json(release);
    } else {
      recordPrivacyOutcome("SUPPRESSED");
      res.status(200).json({ status: "UNAVAILABLE", code: "NOT_AVAILABLE" });
    }
  } catch (err) {
    if (!(err instanceof AppError)) {
      recordPrivacyOutcome("ERROR");
    }
    toErrorResponse(err, res);
  }
});

// Fetch a released value (The single read path: employer channels read released_artifact only)
app.get("/api/v2/releases/:id", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

    authorize(actor, "release.read", { tenantId: who.tenantId }, who.purpose);

    // Phase 7: The API refuses to return a Plane-B release from an assurance endpoint
    const release = await getRelease(actor, String(req.params.id), "A");
    res.status(200).json(release);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// CSV Export of released value (Plane A enforced to match GET /api/v2/releases/:id)
app.get("/api/v2/releases/:id/export.csv", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);

    authorize(actor, "release.read", { tenantId: who.tenantId }, who.purpose);
    const release = await getRelease(actor, String(req.params.id), "A");
    if (release.status !== "RELEASED") {
      throw new AppError("NOT_FOUND", "No approved release found to export.");
    }

    const headers = "Release ID,Metric,Version,Value,Unit,Period Start,Period End,Quality,Interpretation,Limits,Assurance Label\n";
    const row = `${escapeCsvCell(release.releaseId)},${escapeCsvCell(release.metricName)},${escapeCsvCell(release.version)},${escapeCsvCell(release.value)},${escapeCsvCell(release.unit)},${escapeCsvCell(release.periodStart)},${escapeCsvCell(release.periodEnd)},${escapeCsvCell(release.quality)},${escapeCsvCell(release.interpretation || "")},${escapeCsvCell(release.limits || "")},${escapeCsvCell(release.assuranceLabel || "")}\n`;

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="release-${release.releaseId.slice(0, 8)}.csv"`);
    res.status(200).send(headers + row);
  } catch (err) {
    toErrorResponse(err, res);
  }
});



// Phase 3: Metric Definition Approval Workflow (DRAFT -> APPROVED, immutable once approved)
const CreateMetricDefinitionBody = z.object({
  metricId: z.string().regex(/^[A-Z0-9_]{3,64}$/),
  name: z.string().min(3).max(120),
  description: z.string().min(10).max(500),
  unit: z.string().min(1).max(32),
  minContributors: z.number().int().min(10).optional(),
  minWindowDays: z.number().int().min(28).optional()
}).strict();

app.post("/api/v2/metrics/definitions", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "metric.recalculate", { tenantId: who.tenantId }, who.purpose);
    const input = CreateMetricDefinitionBody.parse(req.body ?? {});
    const created = createMetricDefinitionDraft({
      tenantId: who.tenantId,
      actorId: actor.principalId,
      ...input
    });
    res.status(201).json(created);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

app.post("/api/v2/metrics/definitions/:id/approve", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "metric.recalculate", { tenantId: who.tenantId }, who.purpose);
    const approved = approveMetricDefinition({
      tenantId: who.tenantId,
      definitionId: String(req.params.id),
      approverId: actor.principalId
    });
    res.status(200).json(approved);
  } catch (err) {
    toErrorResponse(err, res);
  }
});

// Trigger metric recomputation after correction (transactional command with audit, outbox, and durable async_job)
app.post("/api/v2/metrics/:id/recalculate", async (req: Request, res: Response) => {
  try {
    const who = await authenticate(getHeader(req, "authorization"));
    const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
    authorize(actor, "metric.recalculate", { tenantId: who.tenantId }, who.purpose);

    const metricId = String(req.params.id);
    if (metricId !== "BOUNDARY_INTRUSION_SHARE") {
      throw new AppError("VALIDATION", "The request failed validation on field(s): metricId.", undefined, undefined, ["metricId"]);
    }
    const idempotencyKey =
      getHeader(req, "idempotency-key") ||
      getHeader(req, "x-idempotency-key");
    if (!idempotencyKey) {
      throw new AppError("VALIDATION", "Header 'Idempotency-Key' is required for metric recalculation.");
    }
    const requestHash = computeRequestHash({ metricId, action: "metric.recalculate" });

    const out = await runCommand({
      tenantId: who.tenantId,
      operation: "metric.recalculate",
      idempotencyKey,
      requestHash,
      actor,
      body: async (tx) => {
        const jobId = crypto.randomUUID();
        let recalculatedCount = 0;
        const staleReleases = (await tx.q("SELECT * FROM privacy_release FOR UPDATE")).rows
          .filter((r: any) => r.metric_id === metricId && r.status === "STALE");
        for (const r of staleReleases) {
          await tx.q("UPDATE privacy_release SET status = $1 WHERE id = $2", ["SUPERSEDED", r.id]);
          await tx.q("UPDATE released_artifact SET status = $1 WHERE release_id = $2", ["SUPERSEDED", r.id]);
          recalculatedCount++;
        }
        await tx.q(
          `INSERT INTO async_job (id, tenant_id, job_type, state, progress, result_summary, error_code)
           VALUES ($1, $2, $3, 'COMPLETED', 100, $4, NULL)`,
          [jobId, who.tenantId, "METRIC_RECALCULATION", JSON.stringify({ status: "SUCCESS", metricId, count: recalculatedCount })]
        );
        return {
          result: {
            jobId,
            status: "COMPLETED",
            count: recalculatedCount,
            message: "Recalculation processed; stale releases marked SUPERSEDED and outbox event recorded."
          },
          audit: {
            purpose: who.purpose,
            command: "metric.recalculate",
            resourceType: "metric_definition",
            resourceId: jobId,
            resourceVersion: 1,
            result: "SUCCESS",
            evidenceRefs: [`metric/${metricId}`, `job/${jobId}`, `superseded:${recalculatedCount}`]
          },
          events: [
            {
              aggregate: "metric_recalculation",
              aggregateId: jobId,
              aggregateVersion: 1,
              eventType: "metric.recalculation.requested",
              schemaVersion: "v1.0",
              purpose: who.purpose,
              refs: [`metric/${metricId}`, `job/${jobId}`]
            }
          ]
        };
      }
    });

    res.status(202).json(out.body);
  } catch (err) {
    toErrorResponse(err, res);
  }
});


registerControlRoutes(app);
registerLifecycleRoutes(app);
registerOpsRoutes(app);
registerAdminRoutes(app);
registerTenantAdminRoutes(app);
registerRegistrationRoutes(app);
registerAiActionRoutes(app);
registerPlanesRoutes(app);
registerNotificationRoutes(app);
registerEmailWebhookRoutes(app);
// -------------------------------------------------------------
// Domain S13: Sector work-item endpoints (generic + legal aliases)
// -------------------------------------------------------------
registerSectorWorkRoutes(app, { getHeader });

// Final handler: body-parser and any unrouted error get the safe envelope, never Express's HTML/stack page
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large") {
    return toErrorResponse(new AppError("VALIDATION", "The request body could not be parsed."), res);
  }
  return toErrorResponse(err, res);
});

// -------------------------------------------------------------
// Server Initialization
// -------------------------------------------------------------

// Only listen when run as the entrypoint, so tools can mount the app on an ephemeral port
const server = require.main === module
  ? app.listen(cfg.port, "0.0.0.0", () => {
    console.log(`\x1b[32m[Zoiko Abate Server] Running at http://localhost:${cfg.port}\x1b[0m`);
    console.log(`[Config] Environment: ${cfg.appEnv} | Client URL: ${cfg.clientUrl}`);
    console.log(`[Config] Fixed Clock: ${cfg.fixedClock}`);
  })
  : null;

export { app, server };
