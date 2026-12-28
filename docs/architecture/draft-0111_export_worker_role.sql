-- DRAFT ONLY — DO NOT MOVE TO backend/db/migrations/ UNTIL SECURITY OWNER SIGNS ADR-008.
-- Planned filename upon approval: backend/db/migrations/0111_export_worker_role.sql
-- Reference: docs/architecture/ADR-008-worker-export-credential-and-retention.md
--
-- Purpose:
--   Isolate async tenant export generation from the broad `abate_app` credential so a
--   compromised worker can NEVER read protected work_fact_revision, identity_map,
--   metric_snapshot, or disclosure_ledger tables across tenants.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_export_worker') THEN
    CREATE ROLE abate_export_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
      PASSWORD 'export_worker_pw_replace_in_kms';
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM abate_export_worker;

-- Narrow read-only grants strictly required for AUDIT_LOG and EVIDENCE_PACKAGE exports (under Forced RLS):
GRANT SELECT ON audit_event TO abate_export_worker;
GRANT SELECT ON evidence_package TO abate_export_worker;
GRANT SELECT ON evidence_item TO abate_export_worker;
GRANT SELECT ON released_artifact TO abate_export_worker;

-- Narrow state update grants for export job completion:
GRANT SELECT, INSERT, UPDATE ON tenant_export TO abate_export_worker;
GRANT SELECT, UPDATE ON async_job TO abate_export_worker;

-- Explicit denials on protected/identity/business tables:
REVOKE ALL ON work_fact_revision, identity_map, metric_snapshot, disclosure_ledger,
  principal, organization, auth_session, email_verification_token
  FROM abate_export_worker;
