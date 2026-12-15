-- 0102_email_delivery_and_bounces.sql
-- Adds transactional email delivery status, provider message ID, and bounce tracking
-- to tenant_invitation and platform_tenant_invite, plus hashed email_suppression list.
-- Zero raw email addresses are stored in email_suppression (HMAC-SHA256 hash only).

ALTER TABLE tenant_invitation
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'PENDING'
    CHECK (delivery_status IN ('PENDING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'SUPPRESSED')),
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS delivery_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS bounce_reason text;

ALTER TABLE platform_tenant_invite
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'PENDING'
    CHECK (delivery_status IN ('PENDING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'SUPPRESSED')),
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS delivery_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS bounce_reason text;

CREATE INDEX IF NOT EXISTS idx_tenant_invitation_provider_msg
  ON tenant_invitation (provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_platform_tenant_invite_provider_msg
  ON platform_tenant_invite (provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_suppression (
  email_hash        text PRIMARY KEY,
  reason            text NOT NULL,
  provider_event_id text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    GRANT SELECT ON email_suppression TO abate_app;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, INSERT ON email_suppression TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    GRANT SELECT, INSERT, DELETE ON email_suppression TO abate_platform_admin;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_ops') THEN
    REVOKE ALL ON email_suppression FROM abate_ops;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_public_intake') THEN
    REVOKE ALL ON email_suppression FROM abate_public_intake;
  END IF;
END $$;
