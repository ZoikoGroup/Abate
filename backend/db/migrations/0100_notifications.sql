-- 0100_notifications.sql
-- Tenant-scoped in-app notifications & per-principal preferences with FORCE RLS.
-- Constitutional rule: notification titles and bodies carry IDs and links only —
-- never personal data, employee names, pseudonyms, or below-floor counts.

CREATE TABLE IF NOT EXISTS notification (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  recipient_principal_id uuid NOT NULL REFERENCES principal(id) ON DELETE CASCADE,
  event_type             text NOT NULL CHECK (event_type IN ('APPROVAL_REQUESTED', 'CONTROL_OVERDUE', 'CONNECTOR_STALE', 'JOB_FAILED')),
  severity               text NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  title                  text NOT NULL,
  body                   text NOT NULL,
  resource_type          text,
  resource_id            text,
  action_path            text,
  dedupe_key             text,
  read_at                timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_dedupe
  ON notification (tenant_id, recipient_principal_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notification_recipient_created
  ON notification (tenant_id, recipient_principal_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS notification_preference (
  tenant_id      uuid NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
  principal_id   uuid NOT NULL REFERENCES principal(id) ON DELETE CASCADE,
  event_type     text NOT NULL CHECK (event_type IN ('APPROVAL_REQUESTED', 'CONTROL_OVERDUE', 'CONNECTOR_STALE', 'JOB_FAILED')),
  in_app_enabled boolean NOT NULL DEFAULT true,
  email_enabled  boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, principal_id, event_type)
);

ALTER TABLE notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification FORCE ROW LEVEL SECURITY;

ALTER TABLE notification_preference ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preference FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_tenant_isolation ON notification;
CREATE POLICY notification_tenant_isolation ON notification
  FOR ALL
  TO abate_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS notification_worker_access ON notification;
CREATE POLICY notification_worker_access ON notification
  FOR ALL
  TO abate_worker
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS notification_pref_tenant_isolation ON notification_preference;
CREATE POLICY notification_pref_tenant_isolation ON notification_preference
  FOR ALL
  TO abate_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS notification_pref_worker_read ON notification_preference;
CREATE POLICY notification_pref_worker_read ON notification_preference
  FOR SELECT
  TO abate_worker
  USING (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    GRANT SELECT, INSERT, UPDATE ON notification TO abate_app;
    GRANT SELECT, INSERT, UPDATE ON notification_preference TO abate_app;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, INSERT ON notification TO abate_worker;
    GRANT SELECT ON notification_preference TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    REVOKE ALL ON notification FROM abate_platform_admin;
    REVOKE ALL ON notification_preference FROM abate_platform_admin;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_ops') THEN
    REVOKE ALL ON notification FROM abate_ops;
    REVOKE ALL ON notification_preference FROM abate_ops;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_public_intake') THEN
    REVOKE ALL ON notification FROM abate_public_intake;
    REVOKE ALL ON notification_preference FROM abate_public_intake;
  END IF;
END $$;
