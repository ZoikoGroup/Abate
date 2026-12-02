-- backend/db/migrations/0095_auth_sessions_invites_demo_intake.sql
-- Auth Session Revocation, Single-Use Signed Invites, Tenant Lifecycle States & Demo Request Intake:
-- 1. Expands tenant.state to support full onboarding lifecycle:
--    PROVISIONED -> INVITED -> ACTIVE -> SUSPENDED -> OFFBOARDING (separate from commercial entitlement).
-- 2. Adds `demo_request` (pre-tenant sales intake with consent & no-employee-data attestation).
-- 3. Adds `platform_tenant_invite` (FORCE RLS, single-use signed bootstrap invite for first Tenant Admin,
--    kept separate from Tenant Admin's `tenant_invitation` table to preserve zero-overlap role boundaries).
-- 4. Adds `token_hash` to `tenant_invitation` for signed single-use verification & resend revocation.
-- 5. Adds `auth_session` (FORCE RLS) for server-side session tracking, idle/absolute timeouts,
--    logout revocation, refresh token revocation, sign-out-everywhere, and instant offboarding kill.
-- 6. Adds `admin_session` for server-side Super Admin session revocation.

-- 1. Expand tenant.state lifecycle CHECK constraint safely
DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'tenant'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%state%'
  LOOP
    EXECUTE format('ALTER TABLE public.tenant DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
  ALTER TABLE public.tenant
    ADD CONSTRAINT tenant_state_lifecycle_check
    CHECK (state IN ('PROVISIONED', 'INVITED', 'ACTIVE', 'SUSPENDED', 'OFFBOARDING'));
END $$;

-- 2. Demo Request Intake (pre-tenant, strictly no employee data)
CREATE TABLE IF NOT EXISTS demo_request (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  full_name text NOT NULL,
  organization_name text NOT NULL,
  region text NOT NULL,
  area_of_interest text NOT NULL,
  consent_given boolean NOT NULL CHECK (consent_given = true),
  no_employee_data_confirmed boolean NOT NULL CHECK (no_employee_data_confirmed = true),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'REVIEWED', 'PROVISIONED', 'DECLINED')),
  provisioned_tenant_id uuid REFERENCES tenant(id),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text,
  reviewed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_demo_request_status_created ON demo_request (status, created_at DESC);

GRANT INSERT ON demo_request TO abate_app;
GRANT SELECT, INSERT, UPDATE ON demo_request TO abate_platform_admin;

-- 3. Platform Admin Bootstrap Invite for First Tenant Admin (separate from tenant_invitation)
CREATE TABLE IF NOT EXISTS platform_tenant_invite (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  organization_id uuid NOT NULL REFERENCES organization(id),
  masked_email text NOT NULL,
  email_hash text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  domain_role text NOT NULL DEFAULT 'EMPLOYER_ADMIN' CHECK (domain_role = 'EMPLOYER_ADMIN'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  invited_by text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  version int NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_platform_tenant_invite_tenant ON platform_tenant_invite (tenant_id, status, created_at DESC);

ALTER TABLE platform_tenant_invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_tenant_invite FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_tenant_invite_admin_manage ON platform_tenant_invite;
CREATE POLICY platform_tenant_invite_admin_manage ON platform_tenant_invite
  FOR ALL TO abate_platform_admin
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS platform_tenant_invite_tenant_accept ON platform_tenant_invite;
CREATE POLICY platform_tenant_invite_tenant_accept ON platform_tenant_invite
  FOR SELECT TO abate_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON platform_tenant_invite TO abate_platform_admin;
GRANT SELECT ON platform_tenant_invite TO abate_app;

-- 4. Signed single-use token hash on Tenant Admin invitations
ALTER TABLE tenant_invitation ADD COLUMN IF NOT EXISTS token_hash text;
CREATE INDEX IF NOT EXISTS idx_tenant_invitation_token_hash ON tenant_invitation (token_hash) WHERE token_hash IS NOT NULL;

-- 5. Server-side Tenant Auth Sessions (revocation, idle/absolute timeouts, offboarding kill)
CREATE TABLE IF NOT EXISTS auth_session (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  principal_id uuid NOT NULL,
  subject text NOT NULL,
  role text NOT NULL,
  auth_method text NOT NULL CHECK (auth_method IN ('oidc', 'dev')),
  mfa_verified boolean NOT NULL DEFAULT false,
  refresh_token_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text
);

CREATE INDEX IF NOT EXISTS idx_auth_session_tenant_principal ON auth_session (tenant_id, principal_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_auth_session_subject ON auth_session (tenant_id, subject, revoked_at);

ALTER TABLE auth_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_session FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_session_tenant_isolation ON auth_session;
CREATE POLICY auth_session_tenant_isolation ON auth_session
  FOR ALL TO abate_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS auth_session_platform_admin_select ON auth_session;
CREATE POLICY auth_session_platform_admin_select ON auth_session
  FOR SELECT TO abate_platform_admin
  USING (true);

DROP POLICY IF EXISTS auth_session_platform_admin_revoke ON auth_session;
CREATE POLICY auth_session_platform_admin_revoke ON auth_session
  FOR UPDATE TO abate_platform_admin
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON auth_session TO abate_app;
GRANT SELECT (id, tenant_id, principal_id, revoked_at),
      UPDATE (revoked_at, revoked_reason, refresh_token_hash)
  ON auth_session TO abate_platform_admin;

-- 6. Server-side Platform Admin Session Tracking (for immediate Super Admin logout revocation)
CREATE TABLE IF NOT EXISTS admin_session (
  id uuid PRIMARY KEY,
  operator text NOT NULL,
  auth_method text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text
);

CREATE INDEX IF NOT EXISTS idx_admin_session_operator ON admin_session (operator, revoked_at);

GRANT SELECT, INSERT, UPDATE ON admin_session TO abate_platform_admin;
