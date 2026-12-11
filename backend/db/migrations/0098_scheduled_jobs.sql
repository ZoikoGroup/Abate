-- 0098_scheduled_jobs.sql
-- Durable scheduled jobs registry and run history with lease-based overlap protection.
-- Content-free operational tables: never store tenant business payloads or raw stack traces.

CREATE TABLE IF NOT EXISTS scheduled_job (
  job_key          text PRIMARY KEY,
  description      text NOT NULL,
  interval_seconds integer NOT NULL CHECK (interval_seconds >= 30),
  enabled          boolean NOT NULL DEFAULT true,
  state            text NOT NULL DEFAULT 'IDLE' CHECK (state IN ('IDLE', 'RUNNING', 'FAILED')),
  locked_by        text,
  lease_expires_at timestamptz,
  last_run_at      timestamptz,
  next_run_at      timestamptz NOT NULL DEFAULT now(),
  last_status      text CHECK (last_status IS NULL OR last_status IN ('SUCCESS', 'FAILED')),
  last_duration_ms integer,
  last_summary     jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error_code  text,
  last_request_id  text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scheduled_job_run (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key     text NOT NULL REFERENCES scheduled_job(job_key) ON DELETE CASCADE,
  worker_id   text NOT NULL,
  request_id  text NOT NULL,
  status      text NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms integer,
  summary     jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_code  text
);

CREATE INDEX IF NOT EXISTS idx_scheduled_job_due
  ON scheduled_job (next_run_at)
  WHERE enabled = true;

CREATE INDEX IF NOT EXISTS idx_scheduled_job_run_key_started
  ON scheduled_job_run (job_key, started_at DESC);

INSERT INTO scheduled_job (job_key, description, interval_seconds, enabled, next_run_at)
VALUES
  ('retention_sweep', 'Execute due tenant retention policies while respecting legal holds', 3600, true, now()),
  ('outbox_prune', 'Prune published outbox_event rows older than configured retention window', 21600, true, now()),
  ('connector_freshness_check', 'Evaluate connector freshness from ops_connector_health and update stale gauge', 300, true, now())
ON CONFLICT (job_key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON scheduled_job TO abate_worker;
    GRANT SELECT, INSERT, UPDATE ON scheduled_job_run TO abate_worker;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_ops') THEN
    GRANT SELECT ON scheduled_job TO abate_ops;
    GRANT SELECT ON scheduled_job_run TO abate_ops;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    GRANT SELECT ON scheduled_job TO abate_platform_admin;
    GRANT SELECT ON scheduled_job_run TO abate_platform_admin;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_app') THEN
    REVOKE ALL ON scheduled_job FROM abate_app;
    REVOKE ALL ON scheduled_job_run FROM abate_app;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_public_intake') THEN
    REVOKE ALL ON scheduled_job FROM abate_public_intake;
    REVOKE ALL ON scheduled_job_run FROM abate_public_intake;
  END IF;
END $$;
