// backend/tools/preflight-staging.ts
// Fixed-Staging Pre-Flight Verifier (G-08, G-09, G-10, G-20, G-23):
// Verifies runtime config hardening, all 10 non-superuser PostgreSQL pools (incl. abate_public_intake),
// WAL/PITR archiving readiness, and S3-compatible object store health + versioning + round-trip integrity.
// Pass --allow-local to rehearse against local Docker PG + MinIO without staging secrets.

import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { buildConfig, isDevTokenEnabled, isHardenedEnv, validateRuntimeConfig } from "../src/platform/config";
import { getObjectStore, putVerified, readVerified } from "../src/platform/object-store";

interface PreflightCheck {
  name: string;
  passed: boolean;
  detail: string;
}

async function main() {
  const allowLocal = process.argv.includes("--allow-local");
  console.log("\x1b[36m=== Zoiko Abate Staging Environment Pre-Flight Audit ===\x1b[0m\n");

  const cfg = buildConfig(process.env);
  const checks: PreflightCheck[] = [];

  const record = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail });
    console.log(`  ${passed ? "\x1b[32m✔\x1b[0m" : "\x1b[31m✖\x1b[0m"} ${name}: ${detail}`);
  };

  // 1. Runtime configuration & secret-manager validation
  const configProblems = validateRuntimeConfig(cfg, process.env);
  record(
    "Runtime config & secret hygiene",
    configProblems.length === 0,
    configProblems.length === 0
      ? `APP_ENV=${cfg.appEnv}, devTokensEnabled=${isDevTokenEnabled(cfg)}, objectStoreMode=${cfg.objectStoreMode}`
      : configProblems.join("; ")
  );

  if (!allowLocal) {
    record(
      "Hardened environment & dev token lockdown",
      isHardenedEnv(cfg.appEnv) && !isDevTokenEnabled(cfg),
      `APP_ENV=${cfg.appEnv}, disableDevToken=${cfg.disableDevToken}`
    );
    record(
      "ABATE_MEASURED_ENV fixed host label set",
      Boolean(process.env.ABATE_MEASURED_ENV),
      process.env.ABATE_MEASURED_ENV || "Missing ABATE_MEASURED_ENV=<provider-region-size>"
    );
  }

  // 2. Verify all 10 PostgreSQL runtime/migrator pools connect as non-superuser NOBYPASSRLS
  const rolePools: Array<[string, string]> = [
    ["abate_migrator", cfg.databaseUrlMigrator],
    ["abate_app", cfg.databaseUrlApp],
    ["abate_worker", cfg.databaseUrlWorker],
    ["abate_identity", cfg.databaseUrlIdentity],
    ["abate_protected_compute", cfg.databaseUrlProtectedCompute],
    ["abate_release_compiler", cfg.databaseUrlReleaseCompiler],
    ["abate_performance", cfg.databaseUrlPerformance],
    ["abate_ops", cfg.databaseUrlOps],
    ["abate_platform_admin", cfg.databaseUrlPlatformAdmin],
    ["abate_public_intake", cfg.databaseUrlPublicIntake]
  ];

  const badPools: string[] = [];
  for (const [expectedRole, url] of rolePools) {
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 4000 });
    try {
      const res = await pool.query<{
        usr: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
      }>(
        `SELECT current_user AS usr, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole
         FROM pg_roles r WHERE r.rolname = current_user`
      );
      const row = res.rows[0];
      if (!row || row.usr !== expectedRole || row.rolsuper || row.rolbypassrls || row.rolcreatedb || row.rolcreaterole) {
        badPools.push(`${expectedRole}(got=${row?.usr},super=${row?.rolsuper},bypass=${row?.rolbypassrls})`);
      }
    } catch (err: any) {
      badPools.push(`${expectedRole}(unreachable: ${err?.code || err?.message || "err"})`);
    } finally {
      await pool.end().catch(() => {});
    }
  }
  record(
    "PostgreSQL 10-role non-superuser pool connectivity",
    badPools.length === 0,
    badPools.length === 0 ? "All 10 pools (incl. abate_public_intake) connected as expected non-superuser NOBYPASSRLS roles" : badPools.join("; ")
  );

  // 3. WAL / PITR & Forced RLS check on live Postgres
  const migPool = new Pool({ connectionString: cfg.databaseUrlMigrator, connectionTimeoutMillis: 4000 });
  try {
    const walRes = await migPool.query<{ name: string; setting: string }>(
      `SELECT name, setting FROM pg_settings WHERE name IN ('wal_level', 'archive_mode', 'archive_timeout')`
    );
    const settings = Object.fromEntries(walRes.rows.map((r) => [r.name, r.setting]));
    const walOk = settings.wal_level === "replica" || settings.wal_level === "logical";
    const archiveOk = settings.archive_mode === "on" && Number(settings.archive_timeout || 0) > 0 && Number(settings.archive_timeout || 0) <= 900;
    record(
      "PostgreSQL WAL / PITR configuration",
      allowLocal ? walOk : walOk && archiveOk,
      `wal_level=${settings.wal_level}, archive_mode=${settings.archive_mode}, archive_timeout=${settings.archive_timeout}s`
    );
  } catch (err: any) {
    record("PostgreSQL WAL / PITR configuration", false, `Query failed: ${err?.message || err}`);
  } finally {
    await migPool.end().catch(() => {});
  }

  // 4. Durable S3-compatible object store health, versioning & integrity round-trip (G-20)
  const store = getObjectStore(cfg);
  const health = await store.health();
  record("Object store reachability", health.ok, `${store.mode}: ${health.detail}`);

  if (store.mode === "s3" && typeof store.getBucketVersioning === "function") {
    try {
      const versioning = await store.getBucketVersioning();
      record(
        "Object store bucket versioning (G-20)",
        versioning === "Enabled",
        `Bucket '${cfg.objectStoreBucket}' versioning=${versioning}, SSE=${cfg.objectStoreSse || "bucket-default"}`
      );
      const probeKey = `preflight/probe-${crypto.randomUUID()}.json`;
      const probeBody = JSON.stringify({ probe: true, at: new Date().toISOString() });
      const probeHash = crypto.createHash("sha256").update(probeBody, "utf8").digest("hex");
      await putVerified(store, probeKey, probeBody, probeHash);
      await readVerified(store, probeKey, probeHash);
      record("Object store putVerified/readVerified integrity", true, `Verified SHA-256 round-trip on ${probeKey}`);
    } catch (err: any) {
      record("Object store versioning & integrity (G-20)", false, err?.message || String(err));
    }
  } else {
    record(
      "Object store durable S3 mode (G-20)",
      allowLocal,
      allowLocal ? "Running in memory mode (--allow-local)" : "OBJECT_STORE_MODE must be 's3' on staging"
    );
  }

  // 5. OIDC JWKS reachability (Item 3)
  if (cfg.oidcJwksUri) {
    try {
      const jwksRes = await fetch(cfg.oidcJwksUri);
      const jwksJson = (await jwksRes.json().catch(() => ({}))) as { keys?: unknown[] };
      const validKeys = jwksRes.ok && Array.isArray(jwksJson.keys) && jwksJson.keys.length > 0;
      record("OIDC JWKS URI reachability", validKeys, `HTTP ${jwksRes.status}, keys=${Array.isArray(jwksJson.keys) ? jwksJson.keys.length : 0}`);
    } catch (err: any) {
      record("OIDC JWKS URI reachability", allowLocal, err?.message || String(err));
    }
  }

  // 6. Email sending domain SPF & DMARC DNS TXT alignment (Item 4)
  const senderAddr = (process.env.SMTP_FROM || process.env.EMAIL_FROM || "").trim();
  const senderDomain = senderAddr.includes("@") ? senderAddr.split("@").pop()!.trim().toLowerCase() : "";
  if (senderDomain && !senderDomain.endsWith(".local") && !senderDomain.endsWith(".example")) {
    try {
      const spfRecords = (await dns.resolveTxt(senderDomain)).map((r) => r.join(""));
      const hasSpf = spfRecords.some((r) => r.toLowerCase().startsWith("v=spf1"));
      record("Email DNS SPF alignment", allowLocal ? true : hasSpf, `domain=${senderDomain}, spf=${hasSpf}`);
    } catch (err: any) {
      record("Email DNS SPF alignment", allowLocal, `domain=${senderDomain}: ${err?.code || err?.message || err}`);
    }
    try {
      const dmarcRecords = (await dns.resolveTxt(`_dmarc.${senderDomain}`)).map((r) => r.join(""));
      const hasDmarc = dmarcRecords.some((r) => r.toLowerCase().startsWith("v=dmarc1"));
      record("Email DNS DMARC alignment", allowLocal ? true : hasDmarc, `domain=_dmarc.${senderDomain}, dmarc=${hasDmarc}`);
    } catch (err: any) {
      record("Email DNS DMARC alignment", allowLocal, `domain=_dmarc.${senderDomain}: ${err?.code || err?.message || err}`);
    }
  }

  const failed = checks.filter((c) => !c.passed);
  const report = {
    schema: "abate.staging-preflight.v1",
    executedAt: new Date().toISOString(),
    environmentLabel: process.env.ABATE_MEASURED_ENV || os.hostname(),
    appEnv: cfg.appEnv,
    allowLocal,
    passed: failed.length === 0,
    failedCount: failed.length,
    checks
  };

  const outPath = path.resolve(__dirname, "../../evidence/staging-preflight-report.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf-8");
  console.log(`\n  [REPORT] Saved pre-flight report -> ${outPath}`);

  if (failed.length > 0) {
    console.error(`\n\x1b[31m[PREFLIGHT FAILED]\x1b[0m ${failed.length} check(s) failed.\n`);
    process.exit(1);
  }
  console.log(`\n\x1b[32m✔ Staging Pre-Flight PASSED (${checks.length}/${checks.length} checks).\x1b[0m\n`);
}

main().catch((err) => {
  console.error("\x1b[31m[PREFLIGHT ERROR]\x1b[0m", err);
  process.exit(1);
});
