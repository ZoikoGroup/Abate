-- docs/db-audit.sql
-- Zoiko Abate Database Integrity & Least-Privilege Catalog Audit (Section 5.3 + Migrations 0089..0094)
-- Every query MUST return 0 rows in CI (`npm --prefix backend run db:audit -- --require-live`).

-- 1. Tenant tables without ENABLE + FORCE ROW LEVEL SECURITY (expect 0 rows)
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
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

-- 2. Dangerous role attributes on all abate_* roles, including abate_migrator (expect 0 rows)
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
FROM pg_roles
WHERE rolname LIKE 'abate_%'
  AND rolname <> 'abate_admin'
  AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb);

-- 3. Tables owned by runtime roles (expect 0 rows; only abate_migrator owns schema tables)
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
    'abate_privacy',
    'abate_identity'
  );

-- 4. Web role (abate_app) grants on protected tables (expect 0 rows)
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'abate_app'
  AND table_name IN ('metric_snapshot', 'disclosure_ledger', 'identity_map');

-- 5. RLS-enabled tables with no policy (expect 0 rows)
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
  );

-- 6. Published outbox prune DELETE grant missing on outbox_event (0089, expect 0 rows)
SELECT expected_role
FROM unnest(ARRAY['abate_worker', 'abate_ops']) AS expected_role
WHERE NOT EXISTS (
  SELECT 1
  FROM information_schema.role_table_grants g
  WHERE g.grantee = expected_role
    AND g.table_schema = 'public'
    AND g.table_name = 'outbox_event'
    AND g.privilege_type = 'DELETE'
);

-- 7. Published outbox prune DELETE RLS policies missing on outbox_event (0089, expect 0 rows)
SELECT expected_policy
FROM unnest(ARRAY['worker_prune_published', 'ops_prune_published']) AS expected_policy
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'outbox_event'
    AND p.policyname = expected_policy
    AND p.cmd = 'DELETE'
);

-- 8. abate_migrator retains read policy on tenant or connection (0091 drops 0090 read policies; expect 0 rows)
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('tenant', 'connection')
  AND 'abate_migrator' = ANY(roles)
  AND cmd IN ('SELECT', 'ALL');

-- 9. Ops views missing security_invoker=true option (0091, expect 0 rows)
SELECT c.relname AS view_name, c.reloptions
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'v'
  AND c.relname IN ('ops_active_tenants', 'ops_connector_health')
  AND (c.reloptions IS NULL OR NOT ('security_invoker=true' = ANY(c.reloptions)));

-- 10. Unexpected table-level or unapproved column-level grants on tenant/connection (0091/0093/0094, expect 0 rows)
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
  );

-- 11. Missing required narrow column grants on tenant/connection for ops views (0091/0093/0094, expect 0 rows)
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
);

-- 12. abate_platform_admin grants on prohibited tenant business, protected, or invitation tables (0094, expect 0 rows)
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
  );

-- 13. UPDATE/DELETE grants on append-only platform_audit_event (0094, expect 0 rows)
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'platform_audit_event'
  AND grantee IN ('abate_platform_admin', 'abate_ops', 'abate_app', 'abate_worker')
  AND privilege_type IN ('UPDATE', 'DELETE');

-- 14. abate_ops retains broad admin grants revoked by 0094 (expect 0 rows)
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
  );

-- 15. Missing Section 5.1 + 0094 least-privilege roles (expect 0 rows)
SELECT expected_role
FROM unnest(ARRAY[
  'abate_migrator',
  'abate_app',
  'abate_worker',
  'abate_identity',
  'abate_privacy',
  'abate_protected_compute',
  'abate_release_compiler',
  'abate_performance',
  'abate_ops',
  'abate_platform_admin'
]) AS expected_role
WHERE NOT EXISTS (
  SELECT 1 FROM pg_roles r WHERE r.rolname = expected_role
);
