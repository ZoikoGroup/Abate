// backend/tools/test-fast.ts
import "./force-memory-db";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { CreateOrganizationBody } from "../src/contracts";
import { createDevToken, authenticate, authorize, assertAdminMfa, canActorPerform } from "../src/domains/tenant/auth";
import { computeRequestHash, toPgUuid } from "../src/platform/command";
import { AppError } from "../src/platform/errors";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import jwt from "jsonwebtoken";
import { loadConfig, buildConfig, validateRuntimeConfig, assertRuntimeConfig } from "../src/platform/config";
import { S3ObjectStore, putVerified, readVerified, signV4 } from "../src/platform/object-store";
import { sha256Hex } from "../src/platform/canonical";
import { toErrorResponse } from "../src/platform/errors";
import { classifyRoute, telemetry, RequestRecord } from "../src/platform/telemetry";
import { p95, buildSloReport } from "../src/platform/slo";
import { createSupportToken, authenticateSupport, SUPPORT_AUDIENCE } from "../src/domains/support";
import {
  ConsoleEmailProvider,
  inviteLink,
  resolveEmailProvider,
  buildAccessVerificationEmailContent,
  buildInviteEmailContent,
  buildDemoRequestAckContent,
  sanitizeMailerError,
  signEmailWebhookPayload,
  verifyEmailWebhookSignature,
  recordMemoryEmailSuppression,
  isMemoryEmailSuppressed,
  resetMemoryEmailSuppressions
} from "../src/platform/mailer";
import {
  evaluateOperationalAlerts,
  recordPrivacyOutcome,
  resetPrivacyCounters,
  setAiBudgetUtilizationRatio,
  resetOperationalSignals,
  renderPrometheusMetrics
} from "../src/platform/monitoring";
import { parseLimit, parseOptionalIsoTimestamp } from "../src/routes/helpers";
import { claimScheduledJobLease, completeScheduledJobLease, runDueScheduledJobs, listScheduledJobs } from "../src/worker/scheduler";
import {
  assertSafeNotificationContent,
  createNotification,
  listNotifications,
  updateNotificationPreferences,
  resetMemoryNotifications
} from "../src/domains/notifications";
import {
  createTenantExportInTx,
  mintSignedExportDownloadLink,
  readSignedExportBundle,
  resetMemoryExports
} from "../src/domains/lifecycle/export-jobs";
import { verifyEvidenceBundle } from "./verify-evidence";

console.log("\x1b[36m=== Abate Task Runner: test-fast (Unit & Policy Invariants) ===\x1b[0m");

let passed = 0;

function it(name: string, fn: () => void | Promise<void>) {
  try {
    const res = fn();
    if (res instanceof Promise) {
      return res.then(() => {
        console.log(`  \x1b[32m✔\x1b[0m ${name}`);
        passed++;
      }).catch((err) => {
        console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err.message}`);
        process.exit(1);
      });
    }
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err.message}`);
    process.exit(1);
  }
}

async function runTests() {
  it("Zod schema strictly rejects unknown / prohibited fields", () => {
    // Normal payload succeeds
    const valid = CreateOrganizationBody.parse({ name: "Litigation Practice" });
    assert.strictEqual(valid.name, "Litigation Practice");

    // Prohibited / injected fields must throw Zod validation error
    assert.throws(() => {
      CreateOrganizationBody.parse({
        name: "Tax Group",
        keystroke_log: "sensitive_keystrokes_prohibited" // Constitutional boundary violation
      });
    });
  });

  it("Canonical request hash is deterministic regardless of key order", () => {
    const hash1 = computeRequestHash({ name: "Practice A", parentId: "123" });
    const hash2 = computeRequestHash({ parentId: "123", name: "Practice A" });
    assert.strictEqual(hash1, hash2);
  });

  it("AppError formats safe codes and safe status codes", () => {
    const err = new AppError("NOT_FOUND");
    assert.strictEqual(err.statusCode, 404);
    assert.strictEqual(err.code, "NOT_FOUND");
    assert.strictEqual(err.message, "Not found.");
  });

  await it("JWT creation and authentication binds tenant identity strictly", async () => {
    const token = createDevToken({
      tenantId: GOLDEN_01.tenantA.id,
      subject: "auth0|user-fast-test",
      role: "RISK_OWNER"
    });

    const identity = await authenticate(`Bearer ${token}`);
    assert.strictEqual(identity.tenantId, GOLDEN_01.tenantA.id);
    assert.strictEqual(identity.subject, "auth0|user-fast-test");
    assert.strictEqual(identity.role, "RISK_OWNER");
  });

  await it("Authentication fails closed on missing or forged token", async () => {
    await assert.rejects(async () => {
      await authenticate("Bearer forged.or.malformed.token");
    });
    await assert.rejects(async () => {
      await authenticate(null);
    });
  });

  // -------------------------------------------------------------
  // B8: SLOs, safe error logs and zero-impersonation support
  // -------------------------------------------------------------

  it("B8 SLO: nearest-rank p95 and route classes match the register targets", () => {
    assert.strictEqual(p95([]), null);
    assert.strictEqual(p95(Array.from({ length: 100 }, (_, i) => i + 1)), 95);
    assert.strictEqual(p95([7]), 7);

    assert.strictEqual(classifyRoute("GET", "/api/v2/organizations"), "READ");
    assert.strictEqual(classifyRoute("POST", "/api/v2/legal-holds"), "WRITE");
    assert.strictEqual(classifyRoute("POST", "/api/v2/releases/query"), "RELEASED_ANALYTICS");
    assert.strictEqual(classifyRoute("GET", "/api/v2/releases/:id"), "RELEASED_ANALYTICS");
    for (const route of ["/api/health", "/api/v2/ops/slo", "/api/v2/auth/token", "UNMATCHED"]) {
      assert.strictEqual(classifyRoute("GET", route), "EXCLUDED", route);
    }
  });

  it("B8 SLO: report flags a p95 breach and counts only 5xx against availability", () => {
    const rec = (routeClass: RequestRecord["routeClass"], durationMs: number, status = 200): RequestRecord => ({
      requestId: Math.random().toString(36), at: new Date().toISOString(), method: routeClass === "READ" ? "GET" : "POST",
      route: `/r/${routeClass}`, routeClass, status, durationMs, errorCode: null, errorFingerprint: null
    });
    const records = [
      ...Array.from({ length: 100 }, () => rec("READ", 20)),
      ...Array.from({ length: 10 }, () => rec("READ", 900)),      // 10/110 slow > 5% => p95 breaches 500ms
      ...Array.from({ length: 50 }, () => rec("WRITE", 30, 409)), // refusals are not outages
      rec("WRITE", 30, 500),
      rec("EXCLUDED", 5000)
    ];
    const report = buildSloReport(records);
    const byClass = Object.fromEntries(report.latency.map(l => [l.routeClass, l]));

    assert.strictEqual(byClass.READ.status, "BREACHED");
    assert.strictEqual(byClass.WRITE.status, "MET");
    assert.strictEqual(byClass.RELEASED_ANALYTICS.status, "NO_DATA");
    assert.strictEqual(report.availability.requests, 161, "EXCLUDED traffic must not count");
    assert.strictEqual(report.availability.serverErrors, 1);
    assert.strictEqual(report.availability.errorBudget.allowedFailures, 0);
    assert.strictEqual(report.availability.errorBudget.remaining, -1);
    assert.strictEqual(report.overall, "BREACHED");
  });

  it("B8 Safe logs: an internal error is logged as a fingerprint, never its message", () => {
    const DECOY = "DECOY_ROW_VALUE_emp-4471";
    const res: any = { locals: { requestId: "req-safe-log" }, status(c: number) { this.code = c; return this; }, json(b: any) { this.body = b; return this; } };
    const captured: string[] = [];
    const original = console.error;
    console.error = (...args: any[]) => { captured.push(args.map(String).join(" ")); };
    try {
      toErrorResponse(new Error(`duplicate key value violates unique constraint: (subject)=(${DECOY})`), res);
    } finally {
      console.error = original;
    }

    assert.strictEqual(res.code, 500);
    assert.strictEqual(res.body.requestId, "req-safe-log", "Response must carry the request id for support correlation");
    const everything = JSON.stringify({ body: res.body, captured, log: telemetry.errorLog, locals: res.locals });
    assert.ok(!everything.includes(DECOY), "Error content must not reach the response, console or error log");
    assert.strictEqual(res.locals.errorFingerprint?.length, 16);
    assert.ok(telemetry.errorLog.some(e => e.requestId === "req-safe-log"));
  });

  it("B9 Runtime config: local and test keep dev defaults, unknown environments are refused", () => {
    for (const appEnv of ["local", "test"]) {
      const env: NodeJS.ProcessEnv = { APP_ENV: appEnv };
      assert.deepStrictEqual(validateRuntimeConfig(buildConfig(env), env), []);
      assert.strictEqual(buildConfig(env).objectStoreMode, "memory");
    }
    const odd: NodeJS.ProcessEnv = { APP_ENV: "prod" };
    const problems = validateRuntimeConfig(buildConfig(odd), odd);
    assert.strictEqual(problems.length, 1);
    assert.ok(problems[0].includes("APP_ENV"));
  });

  it("B9 Runtime config: production and staging fail closed on defaults, weak or shared secrets", () => {
    for (const appEnv of ["production", "staging"]) {
      const bare: NodeJS.ProcessEnv = { APP_ENV: appEnv };
      const problems = validateRuntimeConfig(buildConfig(bare), bare).join(" | ");
      for (const name of [
        "AUTH_SECRET", "SUPPORT_AUTH_SECRET", "ACTION_GRANT_SECRET", "PSEUDONYM_SECRET", "OBJECT_STORE_SECRET_KEY",
        "DATABASE_URL_MIGRATOR", "DATABASE_URL_APP", "DATABASE_URL_WORKER", "DATABASE_URL_PLATFORM_ADMIN", "DATABASE_URL_PUBLIC_INTAKE", "OBJECT_STORE_ENDPOINT",
        "OBJECT_STORE_ACCESS_KEY", "ABATE_REQUIRE_PG"
      ]) {
        assert.ok(problems.includes(name), `${appEnv} must flag ${name}`);
      }
      assert.throws(() => assertRuntimeConfig(buildConfig(bare), bare), /Refusing to start/);
    }

    const good: NodeJS.ProcessEnv = {
      APP_ENV: "production",
      AUTH_SECRET: "a".repeat(40),
      SUPPORT_AUTH_SECRET: "b".repeat(40),
      ACTION_GRANT_SECRET: "c".repeat(40),
      PSEUDONYM_SECRET: "e".repeat(40),
      OBJECT_STORE_SECRET_KEY: "d".repeat(40),
      OBJECT_STORE_ACCESS_KEY: "AKIAEXAMPLEACCESS",
      OBJECT_STORE_ENDPOINT: "https://s3.internal.example",
      DATABASE_URL_MIGRATOR: "postgres://m:x@db.internal:5432/abate",
      DATABASE_URL_APP: "postgres://a:x@db.internal:5432/abate",
      DATABASE_URL_WORKER: "postgres://w:x@db.internal:5432/abate",
      DATABASE_URL_PLATFORM_ADMIN: "postgres://pa:x@db.internal:5432/abate",
      DATABASE_URL_PUBLIC_INTAKE: "postgres://pi:x@db.internal:5432/abate",
      ABATE_REQUIRE_PG: "1",
      CLIENT_URL: "https://abate.internal.example",
      AUTH_ISSUER: "https://idp.internal.example/",
      OIDC_JWKS_URI: "https://idp.internal.example/.well-known/jwks.json"
    };
    assert.deepStrictEqual(validateRuntimeConfig(buildConfig(good), good), []);
    assert.doesNotThrow(() => assertRuntimeConfig(buildConfig(good), good));

    const noOidc = { ...good, OIDC_JWKS_URI: "" };
    assert.ok(validateRuntimeConfig(buildConfig(noOidc), noOidc).some(p => p.includes("OIDC_JWKS_URI")));

    const insecureClient = { ...good, CLIENT_URL: "http://abate.internal.example" };
    assert.ok(validateRuntimeConfig(buildConfig(insecureClient), insecureClient).some(p => p.startsWith("CLIENT_URL")));

    const short = { ...good, AUTH_SECRET: "short" };
    assert.ok(validateRuntimeConfig(buildConfig(short), short).some(p => p.startsWith("AUTH_SECRET") && p.includes("32")));

    const shared = { ...good, SUPPORT_AUTH_SECRET: good.AUTH_SECRET };
    assert.ok(validateRuntimeConfig(buildConfig(shared), shared).some(p => p.includes("must all be different")));

    const sameRole = { ...good, DATABASE_URL_APP: good.DATABASE_URL_MIGRATOR };
    assert.ok(validateRuntimeConfig(buildConfig(sameRole), sameRole).some(p => p.includes("DATABASE_URL_APP must differ")));

    const frozen = { ...good, FIXED_CLOCK: "2026-03-02T09:00:00Z" };
    assert.ok(validateRuntimeConfig(buildConfig(frozen), frozen).some(p => p.startsWith("FIXED_CLOCK")));

    const volatile = { ...good, OBJECT_STORE_MODE: "memory" };
    assert.ok(validateRuntimeConfig(buildConfig(volatile), volatile).some(p => p.startsWith("OBJECT_STORE_MODE")));

    // Problem text names variables only and never leaks a secret value
    const leaky = { ...good, AUTH_SECRET: "x".repeat(10) };
    const text = validateRuntimeConfig(buildConfig(leaky), leaky).join(" ");
    assert.ok(!text.includes("xxxxxxxxxx"));
  });

  await it("B8 Zero impersonation: support and tenant credentials are mutually unusable", async () => {
    const cfg = loadConfig();
    const supportToken = createSupportToken({ operator: "ops.alice" });
    assert.strictEqual((await authenticateSupport(`Bearer ${supportToken}`)).operator, "ops.alice");

    // Support token cannot authenticate as a tenant principal
    await assert.rejects(() => authenticate(`Bearer ${supportToken}`), (e: any) => e.code === "UNAUTHENTICATED");

    // Tenant token cannot reach the ops plane
    const tenantToken = createDevToken({ tenantId: GOLDEN_01.tenantA.id, subject: "auth0|user-tenant-a-risk-owner" });
    await assert.rejects(() => authenticateSupport(`Bearer ${tenantToken}`), (e: any) => e.code === "UNAUTHENTICATED");

    // A support-audience token that also names a tenant is refused outright
    const bound = jwt.sign({ sub: "ops.mallory", scope: "platform-support", tenant_id: GOLDEN_01.tenantA.id }, cfg.supportAuthSecret, { issuer: cfg.authIssuer, audience: SUPPORT_AUDIENCE });
    await assert.rejects(() => authenticateSupport(`Bearer ${bound}`), (e: any) => e.code === "UNAUTHENTICATED");

    // The tenant signing key cannot mint support access
    const forged = jwt.sign({ sub: "ops.mallory", scope: "platform-support" }, cfg.authSecret, { issuer: cfg.authIssuer, audience: SUPPORT_AUDIENCE });
    await assert.rejects(() => authenticateSupport(`Bearer ${forged}`), (e: any) => e.code === "UNAUTHENTICATED");
  });

  await it("B9 ObjectStore: SigV4 signing, S3 bucket provisioning, putVerified & readVerified integrity", async () => {
    const authHeader = signV4({
      method: "PUT",
      canonicalPath: "/abate-evidence/t/tenant-a/evidence/abc.json",
      canonicalQuery: "",
      headers: {
        host: "127.0.0.1:9000",
        "x-amz-content-sha256": sha256Hex("{}"),
        "x-amz-date": "20261114T100000Z"
      },
      payloadHash: sha256Hex("{}"),
      accessKey: "minioadmin",
      secretKey: "minioadmin_dev_only",
      region: "us-east-1",
      service: "s3",
      amzDate: "20261114T100000Z"
    });
    assert.ok(authHeader.startsWith("AWS4-HMAC-SHA256 Credential=minioadmin/20261114/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="));

    const objects = new Map<string, string>();
    let bucketExists = false;
    const calls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];

    const mockFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push(`${method} ${url.pathname}${url.search}`);
      seenHeaders.push((init?.headers as Record<string, string>) || {});
      if (url.pathname === "/abate-evidence") {
        if (method === "GET" && url.search === "?versioning=") {
          return new Response(
            `<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>`,
            { status: 200 }
          );
        }
        if (method === "HEAD") {
          return new Response(null, { status: bucketExists ? 200 : 404 });
        }
        if (method === "PUT") {
          bucketExists = true;
          return new Response(null, { status: 200 });
        }
      }
      if (url.pathname.startsWith("/abate-evidence/")) {
        const key = url.pathname.slice("/abate-evidence/".length);
        if (method === "PUT") {
          objects.set(key, String(init?.body ?? ""));
          return new Response(null, { status: 200 });
        }
        if (method === "GET") {
          const val = objects.get(key);
          return val !== undefined ? new Response(val, { status: 200 }) : new Response(null, { status: 404 });
        }
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;

    const store = new S3ObjectStore(
      {
        objectStoreEndpoint: "http://127.0.0.1:9000",
        objectStoreBucket: "abate-evidence",
        objectStoreRegion: "us-east-1",
        objectStoreAccessKey: "minioadmin",
        objectStoreSecretKey: "minioadmin_dev_only",
        objectStoreSse: "AES256"
      },
      mockFetch,
      () => new Date("2026-11-14T10:00:00.000Z")
    );

    const payload = JSON.stringify({ id: "h-1", title: "Overload hazard" });
    const digest = sha256Hex(payload);
    await putVerified(store, "t/tenant-a/evidence/h-1", payload, digest);
    assert.deepStrictEqual(calls.slice(0, 3), [
      "HEAD /abate-evidence",
      "PUT /abate-evidence",
      "PUT /abate-evidence/t/tenant-a/evidence/h-1"
    ]);
    assert.strictEqual(
      seenHeaders[2]?.["x-amz-server-side-encryption"],
      "AES256",
      "S3 PUT must transmit and sign configured SSE header"
    );
    assert.ok(
      String(seenHeaders[2]?.authorization || "").includes("x-amz-server-side-encryption"),
      "SigV4 SignedHeaders must include x-amz-server-side-encryption"
    );
    assert.strictEqual(await store.getBucketVersioning(), "Enabled", "S3 versioning XML status must parse as Enabled");

    const got = await readVerified(store, "t/tenant-a/evidence/h-1", digest);
    assert.strictEqual(got, payload);

    // Tamper stored object and assert readVerified rejects
    objects.set("t/tenant-a/evidence/h-1", JSON.stringify({ id: "h-1", title: "TAMPERED" }));
    await assert.rejects(
      () => readVerified(store, "t/tenant-a/evidence/h-1", digest),
      /failed integrity verification/
    );

    // Writing with mismatched digest rejects fail-closed
    await assert.rejects(
      () => putVerified(store, "t/tenant-a/evidence/bad", payload, "0".repeat(64)),
      /failed integrity verification/
    );

    const h = await store.health();
    assert.strictEqual(h.ok, true);
  });

  it("BE-004 Single RBAC Permission Registry enforces command roles, APPROVER, unknown-command deny, and prohibited purposes", () => {
    const mkActor = (role: string) => ({
      principalId: "00000000-0000-4000-a002-000000000099",
      tenantId: GOLDEN_01.tenantA.id,
      memberships: [{ organization_id: "00000000-0000-4000-a001-000000000001", domain_role: role }]
    });

    // APPROVER can approve controls, VIEWER cannot mutate sector profile or approve
    assert.strictEqual(canActorPerform(mkActor("APPROVER"), "control.approve"), true);
    assert.strictEqual(canActorPerform(mkActor("VIEWER"), "control.approve"), false);
    assert.strictEqual(canActorPerform(mkActor("VIEWER"), "entitlements.read"), true);
    assert.strictEqual(canActorPerform(mkActor("MEMBER"), "entitlements.read"), false);
    assert.strictEqual(canActorPerform(mkActor("REVIEWER"), "tenant.sector_profile.set"), false);
    assert.strictEqual(canActorPerform(mkActor("EMPLOYER_ADMIN"), "tenant.sector_profile.set"), true);

    // Unknown command fails closed
    assert.throws(
      () => authorize(mkActor("RISK_OWNER"), "unregistered.dangerous.command"),
      (err: any) => err instanceof AppError && err.code === "FORBIDDEN"
    );

    // Prohibited purpose fails closed even for RISK_OWNER
    assert.throws(
      () => authorize(mkActor("RISK_OWNER"), "entitlements.read", undefined, "INDIVIDUAL_SCORING"),
      (err: any) => err instanceof AppError && err.code === "FORBIDDEN"
    );

    // Foreign tenant resource returns 404 NOT_FOUND (never reveals existence)
    assert.throws(
      () => authorize(mkActor("RISK_OWNER"), "entitlements.read", { tenantId: GOLDEN_01.tenantB.id }),
      (err: any) => err instanceof AppError && err.code === "NOT_FOUND"
    );
  });

  it("runCommand toPgUuid preserves valid UUIDs and deterministically hashes text keys into valid RFC-4122 UUIDs", () => {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const realUuid = GOLDEN_01.tenantA.id;
    assert.strictEqual(toPgUuid(realUuid), realUuid);

    const a = toPgUuid("outcome_definition:OUTCOME_SIM_WORKLOAD:1");
    const b = toPgUuid("outcome_definition:OUTCOME_SIM_WORKLOAD:1");
    const c = toPgUuid("outcome_definition:OUTCOME_SIM_WORKLOAD:2");
    assert.ok(uuidRe.test(a), `Expected valid UUID, got ${a}`);
    assert.strictEqual(a, b, "Deterministic UUID mapping must be stable");
    assert.notStrictEqual(a, c, "Distinct keys must produce distinct UUIDs");
  });

  await it("EmailProvider templates contain zero tracking pixels and ConsoleEmailProvider never logs tokens or emails", async () => {
    const secretVerifyToken = "verify_secret_tok_9876543210abcdef";
    const secretInviteToken = "invite_secret_tok_9876543210abcdef";
    const secretEmail = "alice.secret@acme-pilot.co.uk";

    const templates = [
      buildAccessVerificationEmailContent({
        fullName: "Alice Example",
        organisationName: "Acme Pilot Ltd",
        verificationToken: secretVerifyToken,
        expiresAt: "2026-12-31T00:00:00Z"
      }),
      buildInviteEmailContent({
        inviteToken: secretInviteToken,
        expiresAt: "2026-12-31T00:00:00Z",
        kind: "first-admin",
        tenantName: "Acme Pilot Ltd"
      }),
      buildDemoRequestAckContent({
        contactName: "Alice Example",
        companyName: "Acme Pilot Ltd",
        requestId: "req-123"
      })
    ];

    for (const tpl of templates) {
      assert.strictEqual(/<img\b/i.test(tpl.html), false, "Email template must contain zero <img> tracking pixels");
      assert.strictEqual(/tracking|pixel|beacon/i.test(tpl.html), false, "Email template must not include tracking beacons");
      assert.strictEqual(/href="[^"]*(verify_secret_tok|invite_secret_tok|token=)/i.test(tpl.html), false, "Email link href must never contain tokens");
    }
    assert.strictEqual(inviteLink(secretInviteToken).includes(secretInviteToken), false, "inviteLink must never put token in URL");
    assert.strictEqual(inviteLink(secretInviteToken).includes("?token="), false, "inviteLink must never put ?token= in URL");

    // Staging & production must refuse ConsoleEmailProvider and dev-token override
    const prevAppEnv = process.env.APP_ENV;
    const prevMailProv = process.env.ABATE_EMAIL_PROVIDER;
    const prevSmtpHost = process.env.SMTP_HOST;
    try {
      delete process.env.SMTP_HOST;
      for (const hardenedEnv of ["staging", "production"] as const) {
        process.env.APP_ENV = hardenedEnv;
        process.env.ABATE_EMAIL_PROVIDER = "console";
        assert.throws(() => resolveEmailProvider(), /ConsoleEmailProvider is prohibited/);
        delete process.env.ABATE_EMAIL_PROVIDER;
        assert.strictEqual(resolveEmailProvider(), null, `Hardened ${hardenedEnv} must never fall back to ConsoleEmailProvider`);

        const badCfg = buildConfig({
          APP_ENV: hardenedEnv,
          ABATE_EMAIL_PROVIDER: "console",
          ABATE_DISABLE_DEV_TOKEN: "0"
        });
        const probs = validateRuntimeConfig(badCfg, {
          APP_ENV: hardenedEnv,
          ABATE_EMAIL_PROVIDER: "console",
          ABATE_DISABLE_DEV_TOKEN: "0"
        });
        assert.ok(probs.some((p) => p.includes("ABATE_EMAIL_PROVIDER=console")));
        assert.ok(probs.some((p) => p.includes("ABATE_DISABLE_DEV_TOKEN")));
      }
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
      if (prevMailProv === undefined) delete process.env.ABATE_EMAIL_PROVIDER;
      else process.env.ABATE_EMAIL_PROVIDER = prevMailProv;
      if (prevSmtpHost === undefined) delete process.env.SMTP_HOST;
      else process.env.SMTP_HOST = prevSmtpHost;
    }

    const loggedLines: string[] = [];
    const provider = new ConsoleEmailProvider((line) => loggedLines.push(line));
    const res = await provider.send({
      to: secretEmail,
      kind: "access-verification",
      ...templates[0]
    });
    assert.strictEqual(res.status, "logged");
    assert.strictEqual(loggedLines.length, 1);
    assert.strictEqual(loggedLines[0].includes(secretVerifyToken), false, "Console provider must never log verification token");
    assert.strictEqual(loggedLines[0].includes(secretEmail), false, "Console provider must never log raw email address");
    assert.strictEqual(loggedLines[0].includes("acme-pilot.co.uk"), true, "Console provider may log recipient domain only");
  });

  await it("Operability alerts & Alertmanager on-call routes fire for outbox lag, privacy-engine failure, and AI cost", () => {
    resetPrivacyCounters();
    resetOperationalSignals();
    try {
      const baseSlo = {
        latency: [],
        availability: { requests: 100, serverErrors: 0, ratio: 1, target: 0.999, status: "MET" as const }
      };
      const baseDeps = { databaseOk: true, databaseRequired: false, objectStoreOk: true, objectStoreMode: "memory" };

      // 1. Normal k-anonymity suppression NEVER fires privacy-engine error alert
      recordPrivacyOutcome("SUPPRESSED");
      const cleanReport = evaluateOperationalAlerts({
        cfg: loadConfig(),
        sloReport: baseSlo,
        workerMetrics: { state: "RUNNING", queueDepth: 0, queueLagMs: 100, totalDeadLetters: 0, totalProcessed: 10, totalFailures: 0 },
        deps: baseDeps
      });
      const privOk = cleanReport.alerts.find((a) => a.id === "AbatePrivacyEngineErrorsDetected");
      assert.strictEqual(privOk?.state, "OK");
      assert.strictEqual(privOk?.oncallRoute, "oncall-privacy-engine");

      // 2. Privacy error + >5m outbox lag + >=100% AI cost fire with dedicated on-call routes
      recordPrivacyOutcome("ERROR");
      setAiBudgetUtilizationRatio(1.05);
      const firingReport = evaluateOperationalAlerts({
        cfg: loadConfig(),
        sloReport: baseSlo,
        workerMetrics: { state: "RUNNING", queueDepth: 42, queueLagMs: 350_000, totalDeadLetters: 0, totalProcessed: 10, totalFailures: 0 },
        deps: baseDeps
      });

      const byId = new Map(firingReport.alerts.map((a) => [a.id, a]));
      assert.strictEqual(byId.get("AbatePrivacyEngineErrorsDetected")?.state, "FIRING");
      assert.strictEqual(byId.get("AbatePrivacyEngineErrorsDetected")?.oncallRoute, "oncall-privacy-engine");
      assert.strictEqual(byId.get("AbateWorkerQueueLagHigh")?.state, "FIRING");
      assert.strictEqual(byId.get("AbateWorkerQueueLagCritical")?.state, "FIRING");
      assert.strictEqual(byId.get("AbateWorkerQueueLagCritical")?.severity, "critical");
      assert.strictEqual(byId.get("AbateWorkerQueueLagCritical")?.oncallRoute, "oncall-outbox-worker");
      assert.strictEqual(byId.get("AbateAiBudgetHighUtilization")?.state, "FIRING");
      assert.strictEqual(byId.get("AbateAiBudgetExhausted")?.state, "FIRING");
      assert.strictEqual(byId.get("AbateAiBudgetExhausted")?.severity, "critical");
      assert.strictEqual(byId.get("AbateAiBudgetExhausted")?.oncallRoute, "oncall-ai-cost");

      // 3. ops/alerts.prometheus.yml & ops/alertmanager.yml declare all 3 dedicated on-call routes
      const repoRoot = path.resolve(__dirname, "..", "..");
      const promYml = fs.readFileSync(path.join(repoRoot, "ops", "alerts.prometheus.yml"), "utf-8");
      const amYml = fs.readFileSync(path.join(repoRoot, "ops", "alertmanager.yml"), "utf-8");
      for (const route of ["oncall-privacy-engine", "oncall-outbox-worker", "oncall-ai-cost"]) {
        assert.ok(promYml.includes(route), `alerts.prometheus.yml must reference ${route}`);
        assert.ok(amYml.includes(route), `alertmanager.yml must route ${route}`);
      }
      assert.ok(promYml.includes("AbateWorkerQueueLagCritical"));
      assert.ok(promYml.includes("AbateAiBudgetExhausted"));
      assert.ok(amYml.includes("inhibit_rules:"));
    } finally {
      resetPrivacyCounters();
      resetOperationalSignals();
    }
  });

  await it("PR1 Pagination helpers reject invalid limit and malformed ISO timestamps with 400 VALIDATION", async () => {
    assert.strictEqual(parseLimit({ query: {} } as any, 50, 200), 50);
    assert.strictEqual(parseLimit({ query: { limit: "25" } } as any, 50, 200), 25);
    assert.strictEqual(parseLimit({ query: { limit: "999" } } as any, 50, 200), 200);
    assert.throws(() => parseLimit({ query: { limit: "abc" } } as any, 50, 200), (err: any) => err?.code === "VALIDATION");
    assert.throws(() => parseLimit({ query: { limit: "-5" } } as any, 50, 200), (err: any) => err?.code === "VALIDATION");
    assert.throws(() => parseLimit({ query: { limit: "0" } } as any, 50, 200), (err: any) => err?.code === "VALIDATION");

    assert.strictEqual(parseOptionalIsoTimestamp(undefined, "from"), null);
    assert.ok(typeof parseOptionalIsoTimestamp("2026-12-01T00:00:00Z", "from") === "number");
    assert.throws(() => parseOptionalIsoTimestamp("not-a-date", "from"), (err: any) => err?.code === "VALIDATION");
  });

  await it("PR2 Scheduled jobs enforce lease overlap protection and record only safe errorCode + requestId on failure", async () => {
    const claimA = await claimScheduledJobLease("connector_freshness_check", "worker-a", 120);
    assert.ok(claimA, "First worker should acquire lease");
    const claimB = await claimScheduledJobLease("connector_freshness_check", "worker-b", 120);
    assert.strictEqual(claimB, null, "Second concurrent worker must not overlap an active lease");
    await completeScheduledJobLease(claimA!, { ok: true, durationMs: 12, summary: { checked: 2, stale: 0 } });

    const tick = await runDueScheduledJobs({
      workerId: "worker-test",
      jobKeys: ["retention_sweep"],
      handlers: {
        retention_sweep: async () => {
          throw new Error("SENSITIVE_DB_PAYLOAD_LEAK_XYZ");
        }
      }
    });
    assert.strictEqual(tick.executed.length, 1);
    assert.strictEqual(tick.executed[0].status, "FAILED");
    assert.strictEqual(tick.executed[0].errorCode, "JOB_EXECUTION_FAILED");
    assert.ok(tick.executed[0].requestId.startsWith("job-"));

    const jobs = await listScheduledJobs();
    const retJob = jobs.find((j) => j.jobKey === "retention_sweep");
    assert.ok(retJob);
    assert.strictEqual(retJob!.errorCode, "JOB_EXECUTION_FAILED");
    assert.ok(retJob!.requestId?.startsWith("job-"));
    assert.ok(!JSON.stringify(retJob).includes("SENSITIVE_DB_PAYLOAD_LEAK_XYZ"), "Raw exception payload must never appear in scheduled job metadata");
  });

  await it("Item 3 assertAdminMfa refuses unverified MFA in hardened environments and allows verified MFA", async () => {
    const prevEnv = process.env.APP_ENV;
    const prevDisable = process.env.ABATE_DISABLE_DEV_TOKEN;
    try {
      process.env.APP_ENV = "test";
      process.env.ABATE_DISABLE_DEV_TOKEN = "1";
      assert.throws(() => assertAdminMfa({ mfaVerified: false }), (err: any) => err?.code === "UNAUTHENTICATED");
      assert.doesNotThrow(() => assertAdminMfa({ mfaVerified: true }));
    } finally {
      if (prevEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevEnv;
      if (prevDisable === undefined) delete process.env.ABATE_DISABLE_DEV_TOKEN;
      else process.env.ABATE_DISABLE_DEV_TOKEN = prevDisable;
    }
  });

  await it("Item 5 Notifications reject PII/below-floor counts, honor preferences, and enforce tenant isolation", async () => {
    resetMemoryNotifications();
    assert.throws(() => assertSafeNotificationContent("Alert", "Contact alice@example.com"), (e: any) => e?.code === "VALIDATION");
    assert.throws(() => assertSafeNotificationContent("Alert", "User psn_abcdef1234 flagged"), (e: any) => e?.code === "VALIDATION");
    assert.throws(() => assertSafeNotificationContent("Alert", "Cohort size n=7 below floor"), (e: any) => e?.code === "VALIDATION");

    const tA = GOLDEN_01.tenantA.id;
    const tB = GOLDEN_01.tenantB.id;
    const p1 = "00000000-0000-4000-a002-000000000001";
    const created = await createNotification({
      tenantId: tA,
      recipientPrincipalId: p1,
      eventType: "APPROVAL_REQUESTED",
      severity: "WARNING",
      title: "Control approval requested",
      body: "Control CTRL-101 awaits review.",
      actionPath: "/app/risk-assurance",
      dedupeKey: "approval:ctrl-101"
    });
    assert.ok(created && created.id);
    const listA = await listNotifications(tA, p1);
    const listB = await listNotifications(tB, p1);
    assert.strictEqual(listA.unreadCount, 1);
    assert.strictEqual(listB.unreadCount, 0, "Foreign tenant must see zero notifications");

    await updateNotificationPreferences(tA, p1, [{ eventType: "CONNECTOR_STALE", inAppEnabled: false }]);
    const suppressedByPref = await createNotification({
      tenantId: tA,
      recipientPrincipalId: p1,
      eventType: "CONNECTOR_STALE",
      title: "Connector stale",
      body: "Connector CONN-9 is stale."
    });
    assert.strictEqual(suppressedByPref, null, "Disabled in-app preference must suppress creation");
  });

  await it("Item 6 Tenant data export creates verifiable Merkle bundle and refuses foreign-tenant signed links", async () => {
    resetMemoryExports();
    const fakeTx: any = {
      q: async () => ({
        rows: [
          {
            id: 1,
            tenant_id: GOLDEN_01.tenantA.id,
            actor_id: "00000000-0000-4000-a002-000000000001",
            purpose: "TENANT_ADMIN",
            command: "organization.create",
            resource_type: "organization",
            resource_id: "00000000-0000-4000-a002-000000000001",
            resource_version: 1,
            result: "SUCCESS",
            evidence_refs: [],
            occurred_at: "2026-12-10T10:00:00Z"
          }
        ],
        rowCount: 1
      })
    };
    const artifact = await createTenantExportInTx(fakeTx, {
      tenantId: GOLDEN_01.tenantA.id,
      requestedBy: "00000000-0000-4000-a002-000000000001",
      exportType: "AUDIT_LOG"
    });
    const link = mintSignedExportDownloadLink(artifact, 300);
    const bytes = await readSignedExportBundle(artifact, GOLDEN_01.tenantA.id, link.token);
    const parsedBundle = JSON.parse(bytes.toString("utf8"));
    const verifyRes = verifyEvidenceBundle(parsedBundle);
    assert.strictEqual(verifyRes.valid, true, `Export bundle must pass standalone verifier: ${verifyRes.errors.join("; ")}`);

    // Foreign tenant must be refused fail-closed
    await assert.rejects(
      () => readSignedExportBundle(artifact, GOLDEN_01.tenantB.id, link.token),
      (err: any) => err?.code === "FORBIDDEN"
    );
  });

  await it("Item 9 Grafana pilot dashboard JSON & prometheus.yml reference live B8-safe metrics only", async () => {
    const repoRoot = path.resolve(__dirname, "..", "..");
    const dashRaw = fs.readFileSync(path.join(repoRoot, "ops", "dashboards", "abate-pilot-overview.json"), "utf-8");
    const promRaw = fs.readFileSync(path.join(repoRoot, "ops", "prometheus.yml"), "utf-8");
    const dash = JSON.parse(dashRaw);
    assert.ok(Array.isArray(dash.panels) && dash.panels.length >= 6);
    assert.ok(promRaw.includes("alerts.prometheus.yml") && promRaw.includes("/metrics"));

    const emitted = renderPrometheusMetrics({
      sloReport: buildSloReport([]),
      workerMetrics: {
        state: "RUNNING",
        queueDepth: 1,
        queueLagMs: 100,
        totalProcessed: 10,
        totalFailures: 0,
        totalDeadLetters: 0,
        outboxPrunedTotal: 0
      },
      deps: { databaseOk: true, databaseRequired: true, objectStoreOk: true, objectStoreMode: "s3" }
    });
    for (const panel of dash.panels) {
      for (const target of panel.targets || []) {
        const metricName = String(target.expr || "").trim();
        assert.ok(emitted.includes(metricName), `Dashboard metric '${metricName}' must be emitted by renderPrometheusMetrics`);
      }
    }
    assert.ok(!dashRaw.toLowerCase().includes("tenant_id"), "Dashboard must not reference tenant_id labels");
  });

  await it("Item 4 Email provider sanitizes SMTP errors, verifies signed bounce webhooks, and enforces hardened provider config", async () => {
    resetMemoryEmailSuppressions();
    const cleaned = sanitizeMailerError(new Error("550 5.1.1 User <alice.smith@customer.co.uk> rejected token=abcdefghijklmnopqrstuvwxyz0123456789"));
    assert.ok(!cleaned.includes("alice.smith@customer.co.uk"), "Sanitized mailer error must never leak raw email");
    assert.ok(!cleaned.includes("abcdefghijklmnopqrstuvwxyz0123456789"), "Sanitized mailer error must never leak long tokens");

    const payload = JSON.stringify({ eventId: "evt-1", eventType: "BOUNCED", providerMessageId: "msg-1" });
    const sig = signEmailWebhookPayload(payload, "webhook-secret-123");
    assert.strictEqual(verifyEmailWebhookSignature(payload, sig, "webhook-secret-123"), true);
    assert.strictEqual(verifyEmailWebhookSignature(payload, `sha256=${sig}`, "webhook-secret-123"), true);
    assert.strictEqual(verifyEmailWebhookSignature(payload, "deadbeef", "webhook-secret-123"), false);

    recordMemoryEmailSuppression("hash_abc", "HARD_BOUNCE", "evt-1");
    assert.strictEqual(isMemoryEmailSuppressed("hash_abc"), true);

    const httpMissing = validateRuntimeConfig(buildConfig({ APP_ENV: "staging", ABATE_EMAIL_PROVIDER: "http" }), {
      APP_ENV: "staging",
      ABATE_EMAIL_PROVIDER: "http"
    });
    assert.ok(httpMissing.some((p) => p.includes("ABATE_EMAIL_PROVIDER=http requires EMAIL_API_URL and EMAIL_API_KEY")));
  });

  await it("Hardening: hashed rate-limit keys, HttpActionProvider allow-list/redirect/DNS/size limits, and consultation attestation RBAC", async () => {
    const { hashRateLimitKey, pruneExpiredRateLimitBuckets } = await import("../src/platform/rate-limit.js");
    const ipHash = hashRateLimitKey("203.0.113.42", "test-secret");
    assert.strictEqual(ipHash.length, 32);
    assert.ok(!ipHash.includes("203.0.113.42"), "Rate-limit key hash must never contain plaintext IP");
    assert.strictEqual(ipHash, hashRateLimitKey("203.0.113.42", "test-secret"), "Rate-limit key hash must be deterministic");
    const pruned = await pruneExpiredRateLimitBuckets();
    assert.ok(typeof pruned.prunedMemory === "number" && typeof pruned.prunedPg === "number");

    const { HttpActionProvider, isLiveActionProviderEnabled } = await import("../src/domains/actions/providers/http-action-provider.js");
    assert.strictEqual(isLiveActionProviderEnabled({}), false, "HttpActionProvider must be off by default");

    // Host allow-list refusal
    const blockedHost = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: "https://evil.example.com/hook",
      allowedHosts: ["hooks.approved.example"],
      fetchImpl: (async () => new Response(JSON.stringify({ messageId: "m1" }), { status: 200 })) as any
    });
    await assert.rejects(() => blockedHost.send({}, { idempotencyKey: "k1", timeoutMs: 1000 }), /allow-list/i);

    // DNS rebinding refusal
    const dnsRebind = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: "https://hooks.approved.example/hook",
      allowedHosts: ["hooks.approved.example"],
      allowLocalInDev: false,
      dnsLookup: async () => [{ address: "127.0.0.1" }],
      fetchImpl: (async () => new Response(JSON.stringify({ messageId: "m1" }), { status: 200 })) as any
    });
    await assert.rejects(() => dnsRebind.send({}, { idempotencyKey: "k2", timeoutMs: 1000 }), /private or reserved/i);

    // Redirect refusal + redirect:'error' option passed
    let seenRedirect: string | undefined;
    const redirectProvider = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: "https://hooks.approved.example/hook",
      allowedHosts: ["hooks.approved.example"],
      fetchImpl: (async (_url: any, init: any) => {
        seenRedirect = init?.redirect;
        return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
      }) as any
    });
    await assert.rejects(() => redirectProvider.send({}, { idempotencyKey: "k3", timeoutMs: 1000 }), /redirect/i);
    assert.strictEqual(seenRedirect, "error", "HttpActionProvider must pass redirect: 'error'");

    // Response size cap
    const hugeResp = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: "https://hooks.approved.example/hook",
      allowedHosts: ["hooks.approved.example"],
      maxResponseBytes: 32,
      fetchImpl: (async () => new Response(JSON.stringify({ messageId: "x".repeat(200) }), { status: 200 })) as any
    });
    await assert.rejects(() => hugeResp.send({}, { idempotencyKey: "k4", timeoutMs: 1000 }), /maximum allowed size/i);

    // Dedicated consultation attestation permission excludes EMPLOYER_ADMIN
    const { PERMISSION_REGISTRY } = await import("../src/domains/tenant/auth.js");
    const rule = PERMISSION_REGISTRY["sector.consultation.attest"];
    assert.ok(rule, "sector.consultation.attest permission must be registered");
    assert.ok(rule.allowedRoles.includes("RISK_OWNER"));
    assert.ok(!rule.allowedRoles.includes("EMPLOYER_ADMIN"), "EMPLOYER_ADMIN must not hold workflow consultation attestation right");
  });

  await it("PR 1–4: Notification producers, unsupported email provider refusal, token/session cleanup job & async tenant export worker", async () => {
    resetMemoryNotifications();
    resetMemoryExports();

    // PR 1: Real notification producers (approval requested, overdue control, stale connector, job failed)
    const {
      emitControlApprovalRequested,
      emitControlOverdueNotification,
      emitStaleConnectorNotification,
      emitJobFailedNotification
    } = await import("../src/domains/notifications/index.js");
    const tA = GOLDEN_01.tenantA.id;
    const principalA = "00000000-0000-4000-a002-000000000001";
    const ctrlId = "00000000-0000-4000-a005-000000000099";

    const sentApproval = await emitControlApprovalRequested({
      tenantId: tA,
      controlId: ctrlId,
      version: 1,
      fallbackPrincipalId: principalA
    });
    assert.ok(sentApproval >= 1, "emitControlApprovalRequested must emit at least one notification");

    const overdue = await emitControlOverdueNotification({
      tenantId: tA,
      ownerPrincipalId: principalA,
      controlId: ctrlId,
      dueDate: "2026-01-01"
    });
    assert.ok(overdue && overdue.eventType === "CONTROL_OVERDUE");

    const staleCount = await emitStaleConnectorNotification({
      tenantId: tA,
      connectionId: "00000000-0000-4000-a006-000000000077",
      source: "zoikotime",
      fallbackPrincipalId: principalA
    });
    assert.ok(staleCount >= 1, "emitStaleConnectorNotification must emit notification");

    const jobFail = await emitJobFailedNotification({
      tenantId: tA,
      recipientPrincipalId: principalA,
      jobId: "00000000-0000-4000-a007-000000000088",
      jobType: "TENANT_EXPORT_AUDIT_LOG",
      errorCode: "EXPORT_FAILED"
    });
    assert.ok(jobFail && jobFail.eventType === "JOB_FAILED");

    const listed = await listNotifications(tA, principalA);
    assert.ok(listed.unreadCount >= 4, `Expected >= 4 unread notifications, got ${listed.unreadCount}`);

    // PR 2: Unsupported email provider refused in staging/production
    const unsupportedEmail = validateRuntimeConfig(buildConfig({ APP_ENV: "staging", ABATE_EMAIL_PROVIDER: "mock" }), {
      APP_ENV: "staging",
      ABATE_EMAIL_PROVIDER: "mock"
    });
    assert.ok(unsupportedEmail.some((p) => p.includes("ABATE_EMAIL_PROVIDER='mock' is unsupported")));

    // PR 3: Scheduled token_and_session_cleanup prunes expired sessions & verification tokens while keeping active ones
    const { runTokenAndSessionCleanup } = await import("../src/worker/scheduler.js");
    const { memDb } = await import("../src/platform/db/mem-db.js");
    const expiredSessId = "00000000-0000-4000-b001-000000000001";
    const activeSessId = "00000000-0000-4000-b001-000000000002";
    const expiredTokId = "00000000-0000-4000-b002-000000000001";
    const activeTokId = "00000000-0000-4000-b002-000000000002";
    const now = new Date("2026-12-21T10:00:00Z");
    memDb.authSessions.set(expiredSessId, {
      id: expiredSessId,
      tenant_id: tA,
      idle_expires_at: "2026-12-18T00:00:00Z",
      absolute_expires_at: "2026-12-18T08:00:00Z",
      revoked_at: null
    });
    memDb.authSessions.set(activeSessId, {
      id: activeSessId,
      tenant_id: tA,
      idle_expires_at: "2026-12-22T00:00:00Z",
      absolute_expires_at: "2026-12-22T08:00:00Z",
      revoked_at: null
    });
    memDb.emailVerificationTokens.set(expiredTokId, {
      id: expiredTokId,
      expires_at: "2026-12-18T00:00:00Z",
      used_at: null
    });
    memDb.emailVerificationTokens.set(activeTokId, {
      id: activeTokId,
      expires_at: "2026-12-22T00:00:00Z",
      used_at: null
    });
    const pruned = await runTokenAndSessionCleanup(now);
    assert.ok(pruned.prunedSessions >= 1, "Expired session must be pruned");
    assert.ok(pruned.prunedVerificationTokens >= 1, "Expired verification token must be pruned");
    assert.strictEqual(memDb.authSessions.has(expiredSessId), false);
    assert.strictEqual(memDb.authSessions.has(activeSessId), true, "Active session must be preserved");
    assert.strictEqual(memDb.emailVerificationTokens.has(expiredTokId), false);
    assert.strictEqual(memDb.emailVerificationTokens.has(activeTokId), true, "Active token must be preserved");
    memDb.authSessions.delete(activeSessId);
    memDb.emailVerificationTokens.delete(activeTokId);

    // PR 4: Async tenant export queues QUEUED and worker drains to COMPLETED verifiable bundle
    const { enqueueTenantExportInTx, processPendingTenantExports, getTenantExportInTx } = await import("../src/domains/lifecycle/export-jobs.js");
    const dummyTx: any = { q: async () => ({ rows: [], rowCount: 0 }) };
    const queued = await enqueueTenantExportInTx(dummyTx, {
      tenantId: tA,
      requestedBy: principalA,
      exportType: "AUDIT_LOG"
    });
    assert.strictEqual(queued.state, "QUEUED");
    const drained = await processPendingTenantExports(5);
    assert.strictEqual(drained.processed, 1);
    assert.strictEqual(drained.failed, 0);
    const doneExport = await getTenantExportInTx(dummyTx, tA, queued.id);
    assert.ok(doneExport && doneExport.state === "COMPLETED" && doneExport.sha256.length === 64);
    const link = mintSignedExportDownloadLink(doneExport, 300);
    const bundleBytes = await readSignedExportBundle(doneExport, tA, link.token);
    const verifyAsync = verifyEvidenceBundle(JSON.parse(bundleBytes.toString("utf8")));
    assert.strictEqual(verifyAsync.valid, true, `Async export bundle must verify: ${verifyAsync.errors.join("; ")}`);

    // Pre-commit audit hardening checks:
    // 1. Deleted auth_session fails closed (cannot revive)
    const { validateAndTouchAuthSession } = await import("../src/platform/session-store.js");
    await assert.rejects(
      () => validateAndTouchAuthSession(tA, expiredSessId, now),
      (err: any) => err?.code === "UNAUTHENTICATED",
      "Deleted session must fail closed with UNAUTHENTICATED"
    );

    // 2. Notification deduplication: repeated CONNECTOR_STALE (same day) and JOB_FAILED (same jobId) emit only once
    const beforeCount = (await listNotifications(tA, principalA)).items.length;
    await emitStaleConnectorNotification({
      tenantId: tA,
      connectionId: "00000000-0000-4000-a006-000000000077",
      source: "zoikotime",
      fallbackPrincipalId: principalA
    });
    await emitJobFailedNotification({
      tenantId: tA,
      recipientPrincipalId: principalA,
      jobId: "00000000-0000-4000-a007-000000000088",
      jobType: "TENANT_EXPORT_AUDIT_LOG",
      errorCode: "EXPORT_FAILED"
    });
    const afterDedupeCount = (await listNotifications(tA, principalA)).items.length;
    assert.strictEqual(afterDedupeCount, beforeCount, "Repeated CONNECTOR_STALE and JOB_FAILED must deduplicate");

    // 3. Export forbidden-content scanner & size limit
    const { assertSafeExportBundle, purgeExpiredTenantExports, MAX_EXPORT_BUNDLE_BYTES } = await import(
      "../src/domains/lifecycle/export-jobs.js"
    );
    assertSafeExportBundle(bundleBytes.toString("utf8"));
    for (const badPayload of [
      '{"table":"metric_snapshot"}',
      '{"table":"disclosure_ledger"}',
      '{"table":"identity_map"}',
      '{"id":"psn_abcd1234"}',
      '{"subject_ref":"emp-1"}',
      '{"note":"cohort n=4"}'
    ]) {
      assert.throws(
        () => assertSafeExportBundle(badPayload),
        (err: any) => err?.code === "FORBIDDEN",
        `Export scanner must reject forbidden payload: ${badPayload}`
      );
    }
    assert.throws(
      () => assertSafeExportBundle("x".repeat(64), 32),
      (err: any) => err?.code === "VALIDATION",
      "Export scanner must enforce MAX_EXPORT_BUNDLE_BYTES ceiling"
    );
    assert.strictEqual(MAX_EXPORT_BUNDLE_BYTES, 10 * 1024 * 1024);

    // 4. Derived-copy retention purge deletes expired export from object store + writes tombstone, while respecting active legal holds
    const holdId = "00000000-0000-4000-c001-000000000001";
    const futureAfterExpiry = new Date(Date.parse(doneExport.expiresAt) + 3600_000);
    memDb.legalHolds.set(holdId, {
      id: holdId,
      tenant_id: tA,
      scope_connection_id: null,
      released_at: null
    });
    const heldRes = await purgeExpiredTenantExports(tA, futureAfterExpiry);
    assert.strictEqual(heldRes.purged, 0, "Active tenant-wide legal hold must prevent purging expired exports");
    assert.ok(heldRes.held >= 1);
    memDb.legalHolds.delete(holdId);

    const purgedRes = await purgeExpiredTenantExports(tA, futureAfterExpiry);
    assert.ok(purgedRes.purged >= 1, "Expired export must be purged once legal hold is released");
    const afterPurge = await getTenantExportInTx(dummyTx, tA, doneExport.id);
    assert.strictEqual(afterPurge, null, "Purged export metadata must be removed");
    const { memoryObjectStore } = await import("../src/platform/object-store.js");
    assert.strictEqual(memoryObjectStore.has(doneExport.objectKey), false, "Purged export object bytes must be deleted from object store");
  });

  await it("Admin MFA claim evaluation accepts RFC 8176 AMR/ACR values and assertAdminMfa fails closed outside local/test", async () => {
    const { hasOidcMfaClaim } = await import("../src/platform/oidc.js");
    const { assertAdminMfa } = await import("../src/domains/tenant/auth.js");
    const { resetConfigCache } = await import("../src/platform/config.js");

    assert.strictEqual(hasOidcMfaClaim({ amr: ["pwd", "mfa"] }), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["hwk"] }), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["totp"] }), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["webauthn"] }), true);
    assert.strictEqual(hasOidcMfaClaim({ acr: "urn:nist:800-63-3:aal2" }), true);
    assert.strictEqual(hasOidcMfaClaim({ acr: "phr" }), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["pwd"] }), false);
    assert.strictEqual(hasOidcMfaClaim({}), false);

    // Local/test with dev tokens enabled permits non-MFA dev personas
    assert.doesNotThrow(() => assertAdminMfa({ mfaVerified: false }));

    // Hardened (ABATE_DISABLE_DEV_TOKEN=1) requires mfaVerified=true
    const prevDisable = process.env.ABATE_DISABLE_DEV_TOKEN;
    try {
      process.env.ABATE_DISABLE_DEV_TOKEN = "1";
      resetConfigCache();
      assert.throws(
        () => assertAdminMfa({ mfaVerified: false }),
        (err: any) => err?.code === "UNAUTHENTICATED" && /MFA/i.test(String(err?.message))
      );
      assert.doesNotThrow(() => assertAdminMfa({ mfaVerified: true }));
    } finally {
      if (prevDisable === undefined) delete process.env.ABATE_DISABLE_DEV_TOKEN;
      else process.env.ABATE_DISABLE_DEV_TOKEN = prevDisable;
      resetConfigCache();
    }
  });

  await it("Review 1(a): safePinnedHttpRequest pins vetted IP (preserving Host) and blocks IPv6, IPv4-mapped hex/dotted, NAT64, and metadata IPs", async () => {
    const http = await import("node:http");
    const { isPrivateOrReservedIp, safePinnedHttpRequest } = await import("../src/platform/ssrf.js");

    // Exhaustive IPv4/IPv6/IPv4-mapped/NAT64/metadata block checks
    for (const badIp of [
      "169.254.169.254",
      "127.0.0.1",
      "10.0.0.5",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd00:ec2::254",
      "::ffff:169.254.169.254",
      "::ffff:127.0.0.1",
      "::ffff:a9fe:a9fe",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:169.254.169.254",
      "64:ff9b::a9fe:a9fe"
    ]) {
      assert.strictEqual(isPrivateOrReservedIp(badIp), true, `Must classify '${badIp}' as private/reserved`);
    }
    assert.strictEqual(isPrivateOrReservedIp("93.184.216.34"), false);
    assert.strictEqual(isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946"), false);

    // Live local socket proof: custom dnsLookup pins 127.0.0.1 (in dev mode allowLocalInDev=true) while preserving Host header
    let observedHost = "";
    const srv = http.createServer((req, res) => {
      observedHost = String(req.headers.host || "");
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const port = (srv.address() as any).port;
    try {
      const okRes = await safePinnedHttpRequest(`http://pinned-api.example:${port}/ok`, {
        allowLocalInDev: true,
        dnsLookup: async () => [{ address: "127.0.0.1" }]
      });
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.pinnedIp, "127.0.0.1");
      assert.strictEqual(observedHost, `pinned-api.example:${port}`, "Host header must remain the original hostname");

      // Redirect must be refused fail-closed
      await assert.rejects(
        () => safePinnedHttpRequest(`http://pinned-api.example:${port}/redirect`, {
          allowLocalInDev: true,
          dnsLookup: async () => [{ address: "127.0.0.1" }]
        }),
        (err: any) => err?.code === "FORBIDDEN" && /redirect/i.test(String(err?.message))
      );

      // DNS returning IPv4-mapped metadata IPv6 must be refused even in dev mode
      await assert.rejects(
        () => safePinnedHttpRequest(`https://evil.example/v1`, {
          allowLocalInDev: false,
          dnsLookup: async () => [{ address: "::ffff:a9fe:a9fe" }]
        }),
        (err: any) => err?.code === "FORBIDDEN"
      );
    } finally {
      srv.close();
    }
  });

  await it("Review 1(c): Pseudonyms carry key version, isolate across tenants, and match pre-change unversioned fixtures", async () => {
    const {
      deriveTenantPseudonymKey,
      derivePseudonym,
      deriveLegacyUnversionedPseudonym,
      deriveAllPseudonymsForSubject,
      parsePseudonymVersion
    } = await import("../src/domains/work/pseudonym.js");
    const master = "master-pseudonym-secret-minimum-32-chars!!";
    const rotated = "rotated-master-secret-minimum-32-chars!!";
    const keyA_v1 = deriveTenantPseudonymKey(master, GOLDEN_01.tenantA.id, "v1");
    const keyB_v1 = deriveTenantPseudonymKey(master, GOLDEN_01.tenantB.id, "v1");
    const keyA_v2 = deriveTenantPseudonymKey(rotated, GOLDEN_01.tenantA.id, "v2");

    const psnA_v1 = derivePseudonym(keyA_v1, "emp-shared-person@corp.example", "v1");
    const psnA_legacy = deriveLegacyUnversionedPseudonym(keyA_v1, "emp-shared-person@corp.example");
    const psnB_v1 = derivePseudonym(keyB_v1, "emp-shared-person@corp.example", "v1");
    const psnA_v2 = derivePseudonym(keyA_v2, "emp-shared-person@corp.example", "v2");

    assert.notStrictEqual(psnA_v1, psnB_v1, "Same subject in two tenants must produce distinct pseudonyms");
    assert.notStrictEqual(psnA_v1, psnA_v2, "Rotated key version must produce a distinct versioned pseudonym");
    assert.strictEqual(parsePseudonymVersion(psnA_v1)?.version, "v1");
    assert.strictEqual(parsePseudonymVersion(psnA_v1)?.legacyUnversioned, false);
    assert.strictEqual(parsePseudonymVersion(psnA_v2)?.version, "v2");
    assert.strictEqual(parsePseudonymVersion(psnA_legacy)?.version, "v1", "Pre-change unversioned pseudonym must be read as v1");
    assert.strictEqual(parsePseudonymVersion(psnA_legacy)?.legacyUnversioned, true);

    // Pre-change unversioned fixture must match both before and after rotating to v2
    const allV1 = deriveAllPseudonymsForSubject({ pseudonymSecret: master, pseudonymKeyVersion: "v1" }, GOLDEN_01.tenantA.id, "emp-shared-person@corp.example");
    assert.ok(allV1.includes(psnA_v1) && allV1.includes(psnA_legacy), "v1 lookup must include pre-change unversioned pseudonym");

    const allV2 = deriveAllPseudonymsForSubject(
      { pseudonymSecret: rotated, pseudonymKeyVersion: "v2", pseudonymSecretPrevious: master, pseudonymKeyVersionPrevious: "v1" },
      GOLDEN_01.tenantA.id,
      "emp-shared-person@corp.example"
    );
    assert.ok(allV2.includes(psnA_v2) && allV2.includes(psnA_v1) && allV2.includes(psnA_legacy), "Rotated v2 lookup must match v2, v1, and pre-change unversioned pseudonym");
  });

  await it("Review 1(d): Configurable OIDC MFA amr/acr rules accept Entra, Okta, and Auth0 token shapes", async () => {
    const { hasOidcMfaClaim } = await import("../src/platform/oidc.js");
    // Entra ID with ngcmfa via OIDC_MFA_AMR_VALUES
    const entraCfg = buildConfig({ OIDC_MFA_AMR_VALUES: "mfa,ngcmfa,hwk" });
    assert.strictEqual(hasOidcMfaClaim({ amr: ["pwd", "ngcmfa"] }, entraCfg), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["pwd"] }, entraCfg), false);

    // Okta with custom loa:2fa via OIDC_MFA_ACR_VALUES + OIDC_MFA_REQUIRE_ACR=1
    const oktaCfg = buildConfig({ OIDC_MFA_ACR_VALUES: "loa:2fa,aal2", OIDC_MFA_REQUIRE_ACR: "1" });
    assert.strictEqual(hasOidcMfaClaim({ amr: ["pwd", "otp"], acr: "urn:okta:loa:2fa:any" }, oktaCfg), true);
    assert.strictEqual(hasOidcMfaClaim({ amr: ["mfa"], acr: "urn:okta:loa:1fa:pwd" }, oktaCfg), false, "OIDC_MFA_REQUIRE_ACR=1 must require acr match");

    // Auth0 standard mfa claim
    const defaultCfg = buildConfig({});
    assert.strictEqual(hasOidcMfaClaim({ amr: ["mfa"] }, defaultCfg), true);
  });

  await it("Review 1(e): CSV escaping protects text formulas while leaving numeric and negative numbers untouched", async () => {
    const { escapeCsvCell } = await import("../src/routes/helpers.js");
    assert.strictEqual(escapeCsvCell(-12.5), "-12.5", "Negative numbers must not be escaped as formulas");
    assert.strictEqual(escapeCsvCell(0), "0");
    assert.strictEqual(escapeCsvCell("-42.3"), `"-42.3"`, "Negative numeric string must not be prefixed with apostrophe");
    assert.strictEqual(escapeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
    assert.strictEqual(escapeCsvCell("+SUM(1,2)"), `"'+SUM(1,2)"`);
    assert.strictEqual(escapeCsvCell("-HYPERLINK(1)"), `"'-HYPERLINK(1)"`);
    assert.strictEqual(escapeCsvCell("@A1"), `"'@A1"`);
  });

  await it("Phase 8-9: Email webhook rejects stale timestamps (401) and replayed events (409) across workers/restarts", async () => {
    const express = (await import("express")).default;
    const http = await import("node:http");
    const {
      registerEmailWebhookRoutes,
      clearEmailWebhookReplayCache,
      claimEmailWebhookReplayKey
    } = await import("../src/routes/webhooks-email.js");
    const { canonicalJson } = await import("../src/platform/canonical.js");
    clearEmailWebhookReplayCache();

    // 0. DB-backed replay claim survives simulated process restart / second worker
    const dbReplayStore = new Set<string>();
    const fakeDbTx = {
      q: async (sql: string, params?: any[]) => {
        if (sql.includes("INSERT INTO email_webhook_replay")) {
          const key = String(params?.[0] || "");
          if (dbReplayStore.has(key)) return { rowCount: 0 };
          dbReplayStore.add(key);
          return { rowCount: 1 };
        }
        return { rowCount: 0 };
      }
    };
    assert.strictEqual(await claimEmailWebhookReplayKey("rk-shared-1", "evt-db-1", fakeDbTx), true);
    clearEmailWebhookReplayCache(); // Simulate process restart / different worker replica
    assert.strictEqual(await claimEmailWebhookReplayKey("rk-shared-1", "evt-db-1", fakeDbTx), false, "DB-backed replay table must reject duplicates across restarts/workers");

    const app = express();
    app.use(express.json());
    registerEmailWebhookRoutes(app);

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const port = (srv.address() as any).port;
    const secret = "abate-local-email-webhook-secret";
    const postEvent = async (bodyObj: Record<string, unknown>, headers: Record<string, string>) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/v2/webhooks/email-events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(bodyObj)
      });
      return { status: res.status, json: await res.json() };
    };

    try {
      const payload = {
        eventId: "evt-replay-test-1",
        eventType: "BOUNCED",
        providerMessageId: "msg-replay-test-1",
        bounceReason: "550 User unknown"
      };
      const sig = signEmailWebhookPayload(canonicalJson(payload), secret);
      const nowSec = Math.floor(Date.now() / 1000);

      // 1. Stale timestamp (> 300s skew) on bounce webhook must be rejected with 401
      const stale = await postEvent(payload, {
        "x-email-webhook-signature": sig,
        "x-email-webhook-timestamp": String(nowSec - 600)
      });
      assert.strictEqual(stale.status, 401, "Stale bounce webhook timestamp must be rejected");

      // 2. Fresh timestamp + valid signature must succeed with 200
      const first = await postEvent(payload, {
        "x-email-webhook-signature": sig,
        "x-email-webhook-timestamp": String(nowSec)
      });
      assert.strictEqual(first.status, 200, "Fresh signed bounce webhook must succeed");

      // 3. Exact replay of the same eventId + signature must be rejected with 409 CONFLICT
      const replay = await postEvent(payload, {
        "x-email-webhook-signature": sig,
        "x-email-webhook-timestamp": String(nowSec)
      });
      assert.strictEqual(replay.status, 409, "Replayed bounce webhook must be rejected with 409");
    } finally {
      srv.close();
      clearEmailWebhookReplayCache();
    }
  });

  await it("Order B (Phases 2 & 4): Async backfill job with progress, credential rotation, and approval expiry reminders", async () => {
    const { seedTwoTenants } = await import("../src/fixtures/seed.js");
    const { createDevToken, authenticate, resolveActor } = await import("../src/domains/tenant/auth.js");
    const {
      startConnectionBackfill,
      getConnectionBackfillProgress,
      rotateConnectionCredentials
    } = await import("../src/domains/ingest/connections.js");
    const { emitControlApprovalReminder } = await import("../src/domains/notifications/index.js");

    await seedTwoTenants({ persistToPostgres: false });
    const tenantA = GOLDEN_01.tenantA.id;
    const connA = "00000000-0000-4000-a004-000000000001";
    const tokenA = createDevToken({
      tenantId: tenantA,
      subject: "auth0|user-tenant-a-risk-owner",
      role: "RISK_OWNER",
      purpose: "WORKPLACE_RISK_ASSESSMENT"
    });
    const whoA = await authenticate(`Bearer ${tokenA}`);
    const actorA = await resolveActor(tenantA, whoA.subject);

    // 1. Backfill rejects inverted window
    await assert.rejects(
      () => startConnectionBackfill({
        who: whoA,
        actor: actorA,
        connectionId: connA,
        windowStart: "2026-03-10T00:00:00Z",
        windowEnd: "2026-03-01T00:00:00Z"
      }),
      (e: any) => e?.code === "VALIDATION"
    );

    // 2. Backfill schedules tracked async_job and reports progress
    const bf = await startConnectionBackfill({
      who: whoA,
      actor: actorA,
      connectionId: connA,
      windowStart: "2026-01-01T00:00:00Z",
      windowEnd: "2026-01-31T00:00:00Z",
      idempotencyKey: "bf-test-1"
    });
    const bfBody = bf.body as any;
    assert.ok(bfBody.jobId && bfBody.status === "QUEUED" && bfBody.progress === 0);
    const prog = await getConnectionBackfillProgress({
      who: whoA,
      actor: actorA,
      connectionId: connA,
      jobId: bfBody.jobId
    });
    assert.strictEqual(prog.state, "QUEUED");
    assert.strictEqual(prog.progress, 0);

    // 3. Connector credential rotation emits fresh key + fingerprint without leaking raw secret
    const rot = await rotateConnectionCredentials({
      who: whoA,
      actor: actorA,
      connectionId: connA,
      reason: "quarterly_rotation",
      idempotencyKey: "rot-test-1"
    });
    const rotBody = rot.body as any;
    assert.ok(String(rotBody.newCredential).startsWith("abate_conn_"));
    assert.strictEqual(String(rotBody.keyFingerprint).length, 16);

    // 3b. Idempotent replay NEVER returns the plaintext one-time credential
    const rotReplay = await rotateConnectionCredentials({
      who: whoA,
      actor: actorA,
      connectionId: connA,
      reason: "quarterly_rotation",
      idempotencyKey: "rot-test-1"
    });
    assert.strictEqual((rotReplay.body as any).newCredential, "[REDACTED_ONE_TIME_SECRET]");
    assert.strictEqual((rotReplay.body as any).keyFingerprint, rotBody.keyFingerprint);

    // 3c. Backfill refuses PAUSED connections
    const { setConnectionState } = await import("../src/domains/ingest/connections.js");
    await setConnectionState({ who: whoA, actor: actorA, connectionId: connA, newState: "PAUSED", idempotencyKey: "pause-bf-test-1" });
    await assert.rejects(
      () => startConnectionBackfill({
        who: whoA,
        actor: actorA,
        connectionId: connA,
        windowStart: "2026-01-01T00:00:00Z",
        windowEnd: "2026-01-31T00:00:00Z",
        idempotencyKey: "bf-paused-test-1"
      }),
      (e: any) => e?.code === "FORBIDDEN"
    );
    await setConnectionState({ who: whoA, actor: actorA, connectionId: connA, newState: "RESUMED", idempotencyKey: "resume-bf-test-1" });

    // 3d. Feature flag precedence: tenant override beats platform default, missing returns false, lookup error fails closed
    const { isFeatureFlagEnabled } = await import("../src/domains/performance/flags.js");
    const overrideTx = {
      tenantId: tenantA,
      q: async () => ({ rowCount: 1, rows: [{ enabled: false }] })
    } as any;
    assert.strictEqual(await isFeatureFlagEnabled(overrideTx, tenantA, "outcomes_plane_b"), false);
    const missingTx = {
      tenantId: tenantA,
      q: async () => ({ rowCount: 0, rows: [] })
    } as any;
    assert.strictEqual(await isFeatureFlagEnabled(missingTx, tenantA, "outcomes_plane_b"), false);
    assert.strictEqual(await isFeatureFlagEnabled(missingTx, tenantA, "unknown_flag_xyz"), false);
    const failingTx = {
      tenantId: tenantA,
      q: async () => { throw new Error("db unavailable"); }
    } as any;
    await assert.rejects(() => isFeatureFlagEnabled(failingTx, tenantA, "outcomes_plane_b"), /db unavailable/);

    // 4. Approval expiry reminder carries IDs & link only (zero PII / contributor counts)
    resetMemoryNotifications();
    const sent = await emitControlApprovalReminder({
      tenantId: tenantA,
      controlId: "00000000-0000-4000-a005-000000000011",
      version: 2,
      reviewDate: "2027-01-15",
      reason: "APPROVAL_EXPIRING",
      fallbackPrincipalId: actorA.principalId
    });
    assert.ok(sent >= 1, "emitControlApprovalReminder must emit reminder notification");
    const notifList = await listNotifications(tenantA, actorA.principalId);
    assert.ok(notifList.items.some((n) => n.actionPath?.includes("/app/risk-assurance?control=")));
  });

  await it("Order B (Phase 3): Metric definition DRAFT -> APPROVED workflow is immutable after approval and enforces floor/window", async () => {
    const {
      resetMemoryMetricDefinitions,
      listMetricDefinitions,
      createMetricDefinitionDraft,
      approveMetricDefinition
    } = await import("../src/domains/privacy/metric-definitions.js");
    resetMemoryMetricDefinitions();
    const tenantA = GOLDEN_01.tenantA.id;

    // Cannot lower contributor floor (< 10) or window (< 28d)
    assert.throws(
      () => createMetricDefinitionDraft({
        tenantId: tenantA,
        actorId: "actor-1",
        metricId: "AFTER_HOURS_DENSITY",
        name: "After-Hours Density",
        description: "Cohort share of late-evening work intervals.",
        unit: "PERCENT",
        minContributors: 5
      }),
      (e: any) => e?.code === "VALIDATION"
    );

    const draft = createMetricDefinitionDraft({
      tenantId: tenantA,
      actorId: "actor-1",
      metricId: "BOUNDARY_INTRUSION_SHARE",
      name: "Boundary Intrusion Share v2",
      description: "Revised cohort boundary intrusion definition with explicit weekend rest rules.",
      unit: "PERCENT"
    });
    assert.strictEqual(draft.status, "DRAFT");
    assert.strictEqual(draft.version, 2);

    const approved = approveMetricDefinition({ tenantId: tenantA, definitionId: draft.id, approverId: "approver-1" });
    assert.strictEqual(approved.status, "APPROVED");
    assert.strictEqual(approved.approvedBy, "approver-1");

    // Immutable after approval: re-approving must fail with 409 CONFLICT
    assert.throws(
      () => approveMetricDefinition({ tenantId: tenantA, definitionId: draft.id, approverId: "approver-2" }),
      (e: any) => e?.code === "CONFLICT"
    );
    assert.ok(listMetricDefinitions(tenantA).length >= 2);
  });

  console.log(`\x1b[32m[SUCCESS] ${passed} fast unit and policy tests passed.\x1b[0m`);
}

runTests();

