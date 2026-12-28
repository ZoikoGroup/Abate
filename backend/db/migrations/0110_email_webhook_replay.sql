-- 0110_email_webhook_replay.sql
-- Durable cross-worker replay protection for signed transactional email webhooks.
-- Survives process restarts and multi-replica deployments; stores only SHA-256 replay keys.

CREATE TABLE IF NOT EXISTS email_webhook_replay (
  replay_key  text PRIMARY KEY,
  event_id    text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_webhook_replay_expires
  ON email_webhook_replay (expires_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, INSERT, DELETE ON email_webhook_replay TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    GRANT SELECT, DELETE ON email_webhook_replay TO abate_platform_admin;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_ops') THEN
    REVOKE ALL ON email_webhook_replay FROM abate_ops;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_public_intake') THEN
    REVOKE ALL ON email_webhook_replay FROM abate_public_intake;
  END IF;
END $$;
