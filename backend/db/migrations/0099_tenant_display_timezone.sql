-- 0099_tenant_display_timezone.sql
-- Adds per-tenant IANA display time zone setting (default Europe/London, en-GB display).
-- Narrow column-level UPDATE grant to abate_app stays strictly bounded by existing FORCE RLS on tenant.

ALTER TABLE tenant
  ADD COLUMN IF NOT EXISTS display_timezone text NOT NULL DEFAULT 'Europe/London';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    GRANT UPDATE (display_timezone) ON tenant TO abate_app;
  END IF;
END $$;
