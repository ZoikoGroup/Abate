// backend/tools/db-audit.ts
// Completion Plan Section 5.3 / G-23 / T-10:
// Runs the five catalog queries from docs/db-audit.sql against live PostgreSQL
// and fails CI on any returned violation row.
// When PostgreSQL is offline (and --require-live is not set), performs a static
// migration audit for FORCE ROW LEVEL SECURITY and immutability triggers.

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { migratorPool } from "../src/platform/db/with-tenant";

const requireLive = process.argv.includes("--require-live");
const REPO_ROOT = path.resolve(__dirname, "../..");
const REPORT_PATH = path.join(REPO_ROOT, "evidence", "db-audit-report.json");

function getGitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "unknown";
  }
}

interface AuditQuery {
  name: string;
  sql: string;
}

const AUDIT_QUERIES: AuditQuery[] = [
  {
    name: "1. Tenant tables without ENABLE + FORCE ROW LEVEL SECURITY",
    sql: `
      SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND EXISTS (
          SELECT 1 FROM information_schema.columns k
          WHERE k.table_schema = 'public'
            AND k.table_name = c.relname
            AND k.column_name = 'tenant_id'
        )
        AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
    `
  },
  {
    name: "2. Dangerous role attributes on all abate_* roles (including abate_migrator)",
    sql: `
      SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
      FROM pg_roles
      WHERE rolname LIKE 'abate_%'
        AND rolname <> 'abate_admin'
        AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)
    `
  },
  {
    name: "3. Tables owned by runtime roles",
    sql: `
      SELECT tablename, tableowner
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tableowner IN (
          'abate_app',
          'abate_worker',
          'abate_protected_compute',
          'abate_release_compiler',
          'abate_performance',
          'abate_ops',
          'abate_platform_admin',
          'abate_public_intake',
          'abate_privacy',
          'abate_identity'
        )
    `
  },
  {
    name: "4. Web role (abate_app) grants on protected tables",
    sql: `
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE grantee = 'abate_app'
        AND table_name IN ('metric_snapshot', 'disclosure_ledger', 'identity_map')
    `
  },
  {
    name: "5. RLS-enabled tables with no policy",
    sql: `
      SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND c.relrowsecurity
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies p
          WHERE p.schemaname = 'public'
            AND p.tablename = c.relname
        )
    `
  },
  {
    name: "6. Published outbox prune DELETE grant missing on outbox_event (0089)",
    sql: `
      SELECT expected_role
      FROM unnest(ARRAY['abate_worker', 'abate_ops']) AS expected_role
      WHERE NOT EXISTS (
        SELECT 1
        FROM information_schema.role_table_grants g
        WHERE g.grantee = expected_role
          AND g.table_schema = 'public'
          AND g.table_name = 'outbox_event'
          AND g.privilege_type = 'DELETE'
      )
    `
  },
  {
    name: "7. Published outbox prune DELETE RLS policies missing on outbox_event (0089)",
    sql: `
      SELECT expected_policy
      FROM unnest(ARRAY['worker_prune_published', 'ops_prune_published']) AS expected_policy
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_policies p
        WHERE p.schemaname = 'public'
          AND p.tablename = 'outbox_event'
          AND p.policyname = expected_policy
          AND p.cmd = 'DELETE'
      )
    `
  },
  {
    name: "8. abate_migrator retains read policy on tenant or connection (0091 must drop 0090 read policies)",
    sql: `
      SELECT tablename, policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('tenant', 'connection')
        AND 'abate_migrator' = ANY(roles)
        AND cmd IN ('SELECT', 'ALL')
    `
  },
  {
    name: "9. Ops views missing security_invoker=true option (0091)",
    sql: `
      SELECT c.relname AS view_name, c.reloptions
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'v'
        AND c.relname IN ('ops_active_tenants', 'ops_connector_health')
        AND (c.reloptions IS NULL OR NOT ('security_invoker=true' = ANY(c.reloptions)))
    `
  },
  {
    name: "10. Unexpected table-level or unapproved column-level grants on tenant/connection for abate_ops or abate_worker (0091/0093/0094)",
    sql: `
      SELECT grantee, table_name, privilege_type, NULL::text AS column_name
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND (
          (table_name = 'connection' AND grantee IN ('abate_ops', 'abate_worker', 'abate_platform_admin')) OR
          (table_name = 'tenant' AND grantee IN ('abate_ops', 'abate_worker', 'abate_platform_admin'))
        )
      UNION ALL
      SELECT grantee, table_name, privilege_type, column_name
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND table_name = 'tenant'
        AND grantee IN ('abate_worker', 'abate_ops')
        AND (privilege_type <> 'SELECT' OR column_name NOT IN ('id', 'region', 'state'))
      UNION ALL
      SELECT grantee, table_name, privilege_type, column_name
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND table_name = 'connection'
        AND (
          (grantee = 'abate_worker') OR
          (grantee IN ('abate_ops', 'abate_platform_admin') AND (privilege_type <> 'SELECT' OR column_name NOT IN ('id', 'source', 'state', 'last_success_at', 'expected_cadence_seconds')))
        )
    `
  },
  {
    name: "11. Missing required narrow column grants on tenant/connection for ops views (0091/0093/0094)",
    sql: `
      SELECT expected.grantee, expected.table_name, expected.column_name
      FROM (VALUES
        ('abate_ops', 'tenant', 'id'),
        ('abate_ops', 'tenant', 'region'),
        ('abate_ops', 'tenant', 'state'),
        ('abate_worker', 'tenant', 'id'),
        ('abate_worker', 'tenant', 'region'),
        ('abate_worker', 'tenant', 'state'),
        ('abate_ops', 'connection', 'id'),
        ('abate_ops', 'connection', 'source'),
        ('abate_ops', 'connection', 'state'),
        ('abate_ops', 'connection', 'last_success_at'),
        ('abate_ops', 'connection', 'expected_cadence_seconds'),
        ('abate_platform_admin', 'connection', 'id'),
        ('abate_platform_admin', 'connection', 'source'),
        ('abate_platform_admin', 'connection', 'state'),
        ('abate_platform_admin', 'connection', 'last_success_at'),
        ('abate_platform_admin', 'connection', 'expected_cadence_seconds')
      ) AS expected(grantee, table_name, column_name)
      WHERE NOT EXISTS (
        SELECT 1
        FROM information_schema.role_column_grants g
        WHERE g.table_schema = 'public'
          AND g.grantee = expected.grantee
          AND g.table_name = expected.table_name
          AND g.column_name = expected.column_name
          AND g.privilege_type = 'SELECT'
      )
    `
  },
  {
    name: "12. abate_platform_admin grants on prohibited tenant business, protected, or invitation tables (0094)",
    sql: `
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_platform_admin'
        AND table_name IN (
          'work_fact_revision', 'metric_snapshot', 'disclosure_ledger', 'identity_map',
          'privacy_decision', 'privacy_release', 'released_artifact',
          'hazard', 'cause', 'intervention', 'approval', 'implementation_receipt', 'evaluation',
          'audit_event', 'ai_run', 'action_attempt',
          'outcome_evaluation', 'ai_change_profile', 'ai_workdesign_assessment',
          'retention_class', 'legal_hold', 'evidence_package', 'evidence_item',
          'rights_request', 'correction', 'source_contract', 'watermark', 'async_job', 'tenant_invitation'
        )
      UNION ALL
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_platform_admin'
        AND table_name IN (
          'work_fact_revision', 'metric_snapshot', 'disclosure_ledger', 'identity_map',
          'privacy_decision', 'privacy_release', 'released_artifact',
          'hazard', 'cause', 'intervention', 'approval', 'implementation_receipt', 'evaluation',
          'audit_event', 'ai_run', 'action_attempt',
          'outcome_evaluation', 'ai_change_profile', 'ai_workdesign_assessment',
          'retention_class', 'legal_hold', 'evidence_package', 'evidence_item',
          'rights_request', 'correction', 'source_contract', 'watermark', 'async_job', 'tenant_invitation'
        )
    `
  },
  {
    name: "13. abate_platform_admin UPDATE/DELETE grants on append-only platform_audit_event (0094)",
    sql: `
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND table_name = 'platform_audit_event'
        AND grantee IN ('abate_platform_admin', 'abate_ops', 'abate_app', 'abate_worker')
        AND privilege_type IN ('UPDATE', 'DELETE')
    `
  },
  {
    name: "14. abate_ops retains broad admin grants revoked by 0094",
    sql: `
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_ops'
        AND table_name IN (
          'organization', 'principal', 'effective_membership',
          'tenant_sector_setting', 'feature_flag', 'platform_user',
          'admin_approval_request', 'tenant_invitation', 'platform_audit_event'
        )
      UNION ALL
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_ops'
        AND table_name IN (
          'organization', 'principal', 'effective_membership',
          'tenant_sector_setting', 'feature_flag', 'platform_user',
          'admin_approval_request', 'tenant_invitation', 'platform_audit_event'
        )
    `
  },
  {
    name: "15. abate_public_intake has non-INSERT privileges (SELECT/UPDATE/DELETE) on any table (0096)",
    sql: `
      SELECT grantee, table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_public_intake'
        AND privilege_type <> 'INSERT'
    `
  },
  {
    name: "16. abate_worker has unexpected table-level SELECT or unapproved column grants on auth_session/email_verification_token (0107)",
    sql: `
      SELECT grantee, table_name, privilege_type, NULL::text AS column_name
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_worker'
        AND table_name IN ('auth_session', 'email_verification_token')
        AND privilege_type <> 'DELETE'
      UNION ALL
      SELECT grantee, table_name, privilege_type, column_name
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_worker'
        AND table_name = 'auth_session'
        AND (privilege_type <> 'SELECT' OR column_name NOT IN ('id', 'idle_expires_at', 'absolute_expires_at', 'revoked_at'))
      UNION ALL
      SELECT grantee, table_name, privilege_type, column_name
      FROM information_schema.role_column_grants
      WHERE table_schema = 'public'
        AND grantee = 'abate_worker'
        AND table_name = 'email_verification_token'
        AND (privilege_type <> 'SELECT' OR column_name NOT IN ('id', 'expires_at', 'used_at'))
    `
  }
];

async function isPgUp(): Promise<boolean> {
  if (!migratorPool) return false;
  try {
    const c = await migratorPool.connect();
    await c.query("SELECT 1");
    c.release();
    return true;
  } catch {
    return false;
  }
}

function runStaticMigrationAudit(): void {
  const migrationsDir = path.resolve(__dirname, "../db/migrations");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const combined = files.map((f) => fs.readFileSync(path.join(migrationsDir, f), "utf-8")).join("\n");

  const requiredPatterns: Array<{ label: string; re: RegExp }> = [
    { label: "audit_event_immutable trigger", re: /CREATE TRIGGER audit_event_immutable/i },
    { label: "metric_definition_immutable_guard trigger", re: /CREATE TRIGGER metric_definition_immutable_guard/i },
    { label: "REVOKE ALL ON metric_snapshot FROM abate_app", re: /REVOKE ALL ON metric_snapshot FROM abate_app/i },
    { label: "REVOKE ALL ON disclosure_ledger FROM abate_app", re: /REVOKE ALL ON disclosure_ledger FROM abate_app/i },
    { label: "REVOKE ALL ON identity_map FROM abate_app", re: /REVOKE ALL ON identity_map FROM abate_app/i },
    { label: "evidence_item_tenant_isolation policy", re: /CREATE POLICY evidence_item_tenant_isolation ON evidence_item/i },
    { label: "tenant_sector_setting FORCE RLS", re: /ALTER TABLE tenant_sector_setting FORCE ROW LEVEL SECURITY/i },
    { label: "async_job FORCE RLS", re: /ALTER TABLE async_job FORCE ROW LEVEL SECURITY/i },
    { label: "ops_active_tenants view", re: /CREATE OR REPLACE VIEW ops_active_tenants/i },
    { label: "ops_connector_health view", re: /CREATE OR REPLACE VIEW ops_connector_health/i },
    { label: "worker_consumer_version table", re: /CREATE TABLE IF NOT EXISTS worker_consumer_version/i },
    { label: "worker_prune_published policy (0089)", re: /CREATE POLICY worker_prune_published ON outbox_event FOR DELETE TO abate_worker/i },
    { label: "ops_prune_published policy (0089)", re: /CREATE POLICY ops_prune_published ON outbox_event FOR DELETE TO abate_ops/i },
    { label: "ops_active_tenants security_invoker (0091)", re: /ALTER VIEW ops_active_tenants SET \(security_invoker = true\)/i },
    { label: "ops_connector_health security_invoker (0091)", re: /ALTER VIEW ops_connector_health SET \(security_invoker = true\)/i },
    { label: "tenant_ops_active_view_read policy (0091)", re: /CREATE POLICY tenant_ops_active_view_read ON tenant/i },
    { label: "connection_ops_health_view_read policy (0091)", re: /CREATE POLICY connection_ops_health_view_read ON connection/i },
    { label: "abate_worker tenant.state column grant (0093)", re: /GRANT SELECT \(state\) ON tenant TO abate_worker/i },
    { label: "abate_platform_admin role & column-limited policies (0094)", re: /CREATE POLICY tenant_platform_admin_manage ON tenant/i },
    { label: "four-eyes distinct approver DB constraint (0094)", re: /chk_four_eyes_distinct_approver/i },
    { label: "tenant_invitation FORCE RLS (0094)", re: /ALTER TABLE tenant_invitation FORCE ROW LEVEL SECURITY/i },
    { label: "abate_ops admin grants revoked (0094)", re: /REVOKE ALL ON principal FROM abate_ops/i },
    { label: "abate_public_intake insert-only grant on access_request (0096)", re: /GRANT INSERT ON access_request TO abate_public_intake/i },
    { label: "tenant_onboarding FORCE RLS (0096)", re: /ALTER TABLE tenant_onboarding FORCE ROW LEVEL SECURITY/i },
    { label: "terms_acceptance FORCE RLS (0096)", re: /ALTER TABLE terms_acceptance FORCE ROW LEVEL SECURITY/i },
    { label: "tenant_offboarding_request FORCE RLS (0096)", re: /ALTER TABLE tenant_offboarding_request FORCE ROW LEVEL SECURITY/i },
    { label: "scheduled_job lease table (0098)", re: /CREATE TABLE IF NOT EXISTS scheduled_job/i },
    { label: "notification FORCE RLS (0100)", re: /ALTER TABLE notification FORCE ROW LEVEL SECURITY/i },
    { label: "tenant_export_artifact FORCE RLS (0101)", re: /ALTER TABLE tenant_export_artifact FORCE ROW LEVEL SECURITY/i },
    { label: "durable rate_limit_bucket table (0104)", re: /CREATE TABLE IF NOT EXISTS rate_limit_bucket/i },
    { label: "rate_limit_prune scheduled job (0106)", re: /'rate_limit_prune'/i },
    { label: "auth_session_worker_prune RLS policy (0107)", re: /CREATE POLICY auth_session_worker_prune ON auth_session\s+FOR DELETE TO abate_worker/i },
    { label: "email_verification_token FORCE RLS & worker prune policy (0107)", re: /ALTER TABLE email_verification_token FORCE ROW LEVEL SECURITY/i },
    { label: "token_and_session_cleanup scheduled job (0107)", re: /'token_and_session_cleanup'/i }
  ];

  let failures = 0;
  for (const p of requiredPatterns) {
    if (!p.re.test(combined)) {
      console.error(`  ✖ Static migration audit missing: ${p.label}`);
      failures++;
    } else {
      console.log(`  ✔ Static migration audit verified: ${p.label}`);
    }
  }
  if (failures > 0) {
    process.exit(1);
  }
}

async function main() {
  console.log("\x1b[36m=== Abate Database Integrity Catalog Audit (docs/db-audit.sql) ===\x1b[0m\n");

  const pgUp = await isPgUp();
  if (!pgUp) {
    if (requireLive) {
      console.error("\x1b[31m[DB-AUDIT FAILED]\x1b[0m --require-live specified, but PostgreSQL is not reachable.");
      process.exit(1);
    }
    console.log("\x1b[33m[INFO] PostgreSQL not reachable locally; running static SQL migration audit...\x1b[0m\n");
    runStaticMigrationAudit();
    console.log("\n\x1b[32m✔ Static DB audit passed. Run with --require-live against PostgreSQL in CI.\x1b[0m\n");
    process.exit(0);
  }

  const client = await migratorPool!.connect();
  let violations = 0;
  const queryResults: Array<{ name: string; rowCount: number; passed: boolean; rows: unknown[] }> = [];
  let rolesPresent: string[] = [];
  let rolesMissing: string[] = [];
  try {
    for (const q of AUDIT_QUERIES) {
      const res = await client.query(q.sql);
      const count = res.rowCount ?? 0;
      queryResults.push({
        name: q.name,
        rowCount: count,
        passed: count === 0,
        rows: count > 0 ? res.rows.slice(0, 20) : []
      });
      if (count > 0) {
        violations += count;
        console.error(`  \x1b[31m✖\x1b[0m ${q.name}: returned ${count} violation row(s):`);
        console.error(JSON.stringify(res.rows, null, 2));
      } else {
        console.log(`  \x1b[32m✔\x1b[0m ${q.name}: 0 rows`);
      }
    }

    // Verify all Section 5.1 roles (+ abate_identity, abate_privacy, abate_platform_admin) exist
    const expectedRoles = [
      "abate_migrator",
      "abate_app",
      "abate_worker",
      "abate_protected_compute",
      "abate_release_compiler",
      "abate_performance",
      "abate_ops",
      "abate_platform_admin",
      "abate_identity",
      "abate_privacy"
    ];
    const rolesRes = await client.query<{ rolname: string }>(
      `SELECT rolname FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname`,
      [expectedRoles]
    );
    const present = new Set(rolesRes.rows.map((r) => r.rolname));
    rolesPresent = Array.from(present).sort();
    rolesMissing = expectedRoles.filter((r) => !present.has(r));
    if (rolesMissing.length > 0) {
      violations += rolesMissing.length;
      console.error(`  \x1b[31m✖\x1b[0m Missing Section 5.1 roles: ${rolesMissing.join(", ")}`);
    } else {
      console.log(`  \x1b[32m✔\x1b[0m All Section 5.1 roles present (${expectedRoles.length}/${expectedRoles.length})`);
    }
  } finally {
    client.release();
  }

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(
    REPORT_PATH,
    JSON.stringify(
      {
        schema: "abate.db-audit-report.v1",
        executedAt: new Date().toISOString(),
        commitSha: getGitSha(),
        mode: "LIVE_POSTGRES",
        environment: process.env.ABATE_MEASURED_ENV || (process.env.CI === "true" ? "github-actions-ci" : "local-live-postgres"),
        totalQueries: queryResults.length,
        violations,
        passed: violations === 0,
        rolesPresent,
        rolesMissing,
        queries: queryResults
      },
      null,
      2
    ) + "\n",
    "utf-8"
  );
  console.log(`  [REPORT] Saved live DB audit evidence -> ${REPORT_PATH}`);

  if (violations > 0) {
    console.error(`\n\x1b[31m[DB-AUDIT FAILED]\x1b[0m ${violations} violation(s) found.\n`);
    process.exit(1);
  }

  console.log("\n\x1b[32m✔ Live PostgreSQL DB audit passed (0 violations).\x1b[0m\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("\x1b[31m[DB-AUDIT ERROR]\x1b[0m", err);
  process.exit(1);
});
