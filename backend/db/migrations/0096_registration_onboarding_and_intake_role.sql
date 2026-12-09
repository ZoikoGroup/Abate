-- backend/db/migrations/0096_registration_onboarding_and_intake_role.sql
-- Registration, Email Verification, Versioned Legal Terms, Guided Tenant Onboarding,
-- Tenant Offboarding Requests, Real UUID on outcome_definition, and Insert-Only Public Intake Role.
--
-- Security & Architecture Rules:
-- 1. Public intake routes run ONLY as `abate_public_intake` (insert-only on access_request,
--    email_verification_token, demo_request; ZERO SELECT/UPDATE/DELETE grants anywhere in public).
-- 2. Public intake NEVER creates a tenant or reveals account existence.
-- 3. `self_serve_signup` feature flag stays OFF (false) by default for approval-based pilot intake.
-- 4. `terms_version` ships strictly as PLACEHOLDER_DRAFT pending Legal & DPO sign-off (G-07).
-- 5. `tenant_onboarding`, `terms_acceptance`, and `tenant_offboarding_request` enforce ENABLE + FORCE RLS.
-- 6. `outcome_definition` gains a genuine stored UUID `id` so audit_event.resource_id and
--    outbox_event.aggregate_id match the stored outcome definition UUID directly.

-- 1. Real UUID `id` on outcome_definition (Finding #1)
ALTER TABLE outcome_definition
  ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS idx_outcome_definition_uid ON outcome_definition (id);

-- 2. Platform-global Access Request table (no tenant_id; short retention; strictly no workforce data)
CREATE TABLE IF NOT EXISTS access_request (
  id uuid PRIMARY KEY,
  full_name text NOT NULL,
  work_email text NOT NULL,
  work_email_hash text NOT NULL,
  organisation_name text NOT NULL,
  job_title text NOT NULL,
  size_band text NOT NULL,
  sector_interest text NOT NULL,
  country text NOT NULL,
  region_interest text NOT NULL,
  message text,
  consent_privacy boolean NOT NULL CHECK (consent_privacy = true),
  consent_contact boolean NOT NULL CHECK (consent_contact = true),
  no_employee_data_confirmed boolean NOT NULL CHECK (no_employee_data_confirmed = true),
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (
    status IN ('PENDING_VERIFICATION', 'VERIFIED', 'INFO_REQUESTED', 'APPROVED', 'REJECTED', 'PROVISIONED')
  ),
  email_verified_at timestamptz,
  reviewed_by text,
  review_reason text,
  reviewed_at timestamptz,
  provisioned_tenant_id uuid REFERENCES tenant(id),
  idempotency_key text UNIQUE,
  retain_until timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_access_request_status_created ON access_request (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_request_email_hash ON access_request (work_email_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_request_retain_until ON access_request (retain_until);

-- 3. Single-use hashed Email Verification Tokens (short expiry; token never stored in plaintext)
CREATE TABLE IF NOT EXISTS email_verification_token (
  id uuid PRIMARY KEY,
  access_request_id uuid NOT NULL REFERENCES access_request(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_token_req ON email_verification_token (access_request_id, created_at DESC);

-- 4. Insert-only Public Intake Grants (abate_public_intake can NEVER read requests back)
REVOKE ALL ON access_request FROM PUBLIC, abate_app, abate_worker, abate_ops, abate_public_intake;
REVOKE ALL ON email_verification_token FROM PUBLIC, abate_app, abate_worker, abate_ops, abate_public_intake;
REVOKE INSERT ON demo_request FROM abate_app;

GRANT INSERT ON access_request TO abate_public_intake;
GRANT INSERT ON email_verification_token TO abate_public_intake;
GRANT INSERT ON demo_request TO abate_public_intake;

GRANT SELECT, INSERT, UPDATE ON access_request TO abate_platform_admin;
GRANT SELECT, INSERT, UPDATE ON email_verification_token TO abate_platform_admin;

-- 5. Versioned Legal Documents (PLACEHOLDER_DRAFT only; awaiting Legal & DPO approval per G-07)
CREATE TABLE IF NOT EXISTS terms_version (
  id uuid PRIMARY KEY,
  doc_type text NOT NULL CHECK (doc_type IN ('TERMS_OF_SERVICE', 'DPA', 'PRIVACY_NOTICE')),
  version text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  content_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'PLACEHOLDER_DRAFT' CHECK (status IN ('PLACEHOLDER_DRAFT', 'ACTIVE', 'SUPERSEDED')),
  effective_from timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_type, version)
);

INSERT INTO terms_version (id, doc_type, version, title, summary, content_sha256, status)
VALUES
  (
    '00000000-0000-4000-a0d1-000000000001',
    'TERMS_OF_SERVICE',
    '0.1-pilot-placeholder',
    'Pilot Terms of Service (Placeholder — Awaiting Legal Sign-Off)',
    'Placeholder document reference for pilot onboarding gate testing. Legal counsel must supply and sign final terms before pilot launch (G-07).',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'PLACEHOLDER_DRAFT'
  ),
  (
    '00000000-0000-4000-a0d1-000000000002',
    'DPA',
    '0.1-pilot-placeholder',
    'Data Processing Agreement (Placeholder — Awaiting Legal & DPO Sign-Off)',
    'Placeholder DPA reference for pilot onboarding gate testing. Legal and DPO must supply and sign final DPA before customer data ingestion (G-07).',
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    'PLACEHOLDER_DRAFT'
  ),
  (
    '00000000-0000-4000-a0d1-000000000003',
    'PRIVACY_NOTICE',
    '0.1-pilot-placeholder',
    'Pilot Privacy Notice (Placeholder — Awaiting DPO Sign-Off)',
    'Placeholder privacy notice reference for intake and tenant administration. DPO must review and sign before pilot launch (G-07).',
    '486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7',
    'PLACEHOLDER_DRAFT'
  )
ON CONFLICT (doc_type, version) DO NOTHING;

GRANT SELECT ON terms_version TO abate_app, abate_platform_admin;

-- 6. Tenant Terms Acceptance (FORCE RLS)
CREATE TABLE IF NOT EXISTS terms_acceptance (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  terms_version_id uuid NOT NULL REFERENCES terms_version(id),
  doc_type text NOT NULL CHECK (doc_type IN ('TERMS_OF_SERVICE', 'DPA', 'PRIVACY_NOTICE')),
  version text NOT NULL,
  accepted_by_principal_id uuid NOT NULL,
  accepted_by_subject text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, doc_type, version)
);

CREATE INDEX IF NOT EXISTS idx_terms_acceptance_tenant ON terms_acceptance (tenant_id, accepted_at DESC);

ALTER TABLE terms_acceptance ENABLE ROW LEVEL SECURITY;
ALTER TABLE terms_acceptance FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS terms_acceptance_tenant_isolation ON terms_acceptance;
CREATE POLICY terms_acceptance_tenant_isolation ON terms_acceptance
  FOR ALL TO abate_app, abate_migrator
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS terms_acceptance_platform_admin_read ON terms_acceptance;
CREATE POLICY terms_acceptance_platform_admin_read ON terms_acceptance
  FOR SELECT TO abate_platform_admin
  USING (true);

GRANT SELECT, INSERT ON terms_acceptance TO abate_app;
GRANT SELECT (id, tenant_id, doc_type, version, accepted_at) ON terms_acceptance TO abate_platform_admin;

-- 7. Guided Tenant Onboarding Wizard State (FORCE RLS)
CREATE TABLE IF NOT EXISTS tenant_onboarding (
  tenant_id uuid PRIMARY KEY REFERENCES tenant(id),
  current_step int NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 8),
  steps_completed jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  completed_by_principal_id uuid,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenant_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_onboarding FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_onboarding_tenant_isolation ON tenant_onboarding;
CREATE POLICY tenant_onboarding_tenant_isolation ON tenant_onboarding
  FOR ALL TO abate_app, abate_migrator
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_onboarding_platform_admin_init ON tenant_onboarding;
CREATE POLICY tenant_onboarding_platform_admin_init ON tenant_onboarding
  FOR ALL TO abate_platform_admin
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON tenant_onboarding TO abate_app;
GRANT SELECT, INSERT ON tenant_onboarding TO abate_platform_admin;

-- 8. Tenant Offboarding Request (routes through retention, legal holds, and tombstones; FORCE RLS)
CREATE TABLE IF NOT EXISTS tenant_offboarding_request (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  requested_by_principal_id uuid NOT NULL,
  requested_by_subject text NOT NULL,
  reason text NOT NULL,
  active_legal_holds_count int NOT NULL DEFAULT 0,
  retention_classes_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'BLOCKED_BY_LEGAL_HOLD', 'APPROVED_FOR_OFFBOARDING', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tenant_offboarding_request_tenant ON tenant_offboarding_request (tenant_id, created_at DESC);

ALTER TABLE tenant_offboarding_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_offboarding_request FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_offboarding_request_tenant_isolation ON tenant_offboarding_request;
CREATE POLICY tenant_offboarding_request_tenant_isolation ON tenant_offboarding_request
  FOR ALL TO abate_app, abate_migrator
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_offboarding_request_platform_admin_read ON tenant_offboarding_request;
CREATE POLICY tenant_offboarding_request_platform_admin_read ON tenant_offboarding_request
  FOR SELECT TO abate_platform_admin
  USING (true);

GRANT SELECT, INSERT, UPDATE ON tenant_offboarding_request TO abate_app;
GRANT SELECT ON tenant_offboarding_request TO abate_platform_admin;

-- 9. Approval-based pilot registration invariant:
-- `feature_flag` defaults every unconfigured flag (including `self_serve_signup`) to false (OFF).
-- No global self-serve signup row is enabled by default.

