-- 0101_tenant_export_artifacts.sql
-- Content-addressed tenant data export artifacts (own audit log & evidence packages)
-- with FORCE RLS and short-lived signed download link verification.

CREATE TABLE IF NOT EXISTS tenant_export_artifact (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  job_id        uuid,
  export_type   text NOT NULL CHECK (export_type IN ('AUDIT_LOG', 'EVIDENCE_PACKAGE')),
  object_key    text NOT NULL,
  sha256        text NOT NULL,
  manifest_hash text NOT NULL,
  byte_size     integer NOT NULL CHECK (byte_size >= 0),
  requested_by  uuid NOT NULL,
  state         text NOT NULL DEFAULT 'COMPLETED' CHECK (state IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
  error_code    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenant_export_artifact_created
  ON tenant_export_artifact (tenant_id, created_at DESC, id DESC);

ALTER TABLE tenant_export_artifact ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_export_artifact FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_export_artifact_isolation ON tenant_export_artifact;
CREATE POLICY tenant_export_artifact_isolation ON tenant_export_artifact
  FOR ALL
  TO abate_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_export_artifact_worker ON tenant_export_artifact;
CREATE POLICY tenant_export_artifact_worker ON tenant_export_artifact
  FOR ALL
  TO abate_worker
  USING (true)
  WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    GRANT SELECT, INSERT, UPDATE ON tenant_export_artifact TO abate_app;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON tenant_export_artifact TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    REVOKE ALL ON tenant_export_artifact FROM abate_platform_admin;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_ops') THEN
    REVOKE ALL ON tenant_export_artifact FROM abate_ops;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_public_intake') THEN
    REVOKE ALL ON tenant_export_artifact FROM abate_public_intake;
  END IF;
END $$;
