-- backend/db/migrations/0104_durable_rate_limit_and_consultations.sql
-- 1. Shared multi-replica rate-limit bucket table for PostgreSQL-backed rate limiting (G-18).
-- 2. Tenant-isolated Sector Consultation Attestation persistence with ENABLE + FORCE RLS.

CREATE TABLE IF NOT EXISTS rate_limit_bucket (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  hit_count int NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket_expires ON rate_limit_bucket (expires_at);

REVOKE ALL ON rate_limit_bucket FROM PUBLIC, abate_worker, abate_public_intake;
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_bucket TO abate_app, abate_ops;

-- Tenant-scoped consultation gate sign-off records (replaces client-only preview simulation)
CREATE TABLE IF NOT EXISTS sector_consultation_attestation (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  sector_key text NOT NULL,
  work_item_ref text NOT NULL,
  applicable_gate text NOT NULL,
  signer_name text NOT NULL,
  mitigation_action text NOT NULL,
  recorded_by_principal_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, recorded_by_principal_id) REFERENCES principal(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_sector_consultation_tenant_recorded
  ON sector_consultation_attestation (tenant_id, recorded_at DESC);

ALTER TABLE sector_consultation_attestation ENABLE ROW LEVEL SECURITY;
ALTER TABLE sector_consultation_attestation FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON sector_consultation_attestation;
CREATE POLICY tenant_isolation ON sector_consultation_attestation
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

REVOKE ALL ON sector_consultation_attestation FROM PUBLIC, abate_worker, abate_public_intake, abate_platform_admin;
GRANT SELECT, INSERT ON sector_consultation_attestation TO abate_app;
