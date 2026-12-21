-- backend/db/migrations/0107_token_session_cleanup.sql
-- Least-privilege scheduled cleanup for expired/revoked auth sessions and
-- expired/used single-use email verification tokens, plus derived-copy export purge grant.
-- abate_worker receives column-scoped SELECT (expiry metadata only, never token_hash/subject)
-- plus DELETE gated by FORCE RLS so active sessions and unused unexpired tokens are completely
-- invisible and undeletable by the worker.

DROP POLICY IF EXISTS auth_session_worker_select_expired ON auth_session;
CREATE POLICY auth_session_worker_select_expired ON auth_session
  FOR SELECT TO abate_worker
  USING (
    absolute_expires_at < now() - interval '24 hours'
    OR idle_expires_at < now() - interval '24 hours'
    OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')
  );

DROP POLICY IF EXISTS auth_session_worker_prune ON auth_session;
CREATE POLICY auth_session_worker_prune ON auth_session
  FOR DELETE TO abate_worker
  USING (
    absolute_expires_at < now() - interval '24 hours'
    OR idle_expires_at < now() - interval '24 hours'
    OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')
  );

ALTER TABLE email_verification_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_verification_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_verification_token_public_insert ON email_verification_token;
CREATE POLICY email_verification_token_public_insert ON email_verification_token
  FOR INSERT TO abate_public_intake
  WITH CHECK (true);

DROP POLICY IF EXISTS email_verification_token_admin_all ON email_verification_token;
CREATE POLICY email_verification_token_admin_all ON email_verification_token
  FOR ALL TO abate_platform_admin
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS email_verification_token_worker_select_expired ON email_verification_token;
CREATE POLICY email_verification_token_worker_select_expired ON email_verification_token
  FOR SELECT TO abate_worker
  USING (
    expires_at < now() - interval '24 hours'
    OR (used_at IS NOT NULL AND used_at < now() - interval '7 days')
  );

DROP POLICY IF EXISTS email_verification_token_worker_prune ON email_verification_token;
CREATE POLICY email_verification_token_worker_prune ON email_verification_token
  FOR DELETE TO abate_worker
  USING (
    expires_at < now() - interval '24 hours'
    OR (used_at IS NOT NULL AND used_at < now() - interval '7 days')
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT (id, idle_expires_at, absolute_expires_at, revoked_at), DELETE ON auth_session TO abate_worker;
    GRANT SELECT (id, expires_at, used_at), DELETE ON email_verification_token TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    GRANT DELETE ON tenant_export_artifact TO abate_app;
  END IF;
END $$;

INSERT INTO scheduled_job (job_key, description, interval_seconds, enabled, next_run_at)
VALUES (
  'token_and_session_cleanup',
  'Prune expired/revoked auth sessions and expired single-use verification tokens',
  3600,
  true,
  now()
)
ON CONFLICT (job_key) DO NOTHING;
