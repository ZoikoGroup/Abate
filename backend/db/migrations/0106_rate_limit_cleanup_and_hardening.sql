-- backend/db/migrations/0106_rate_limit_cleanup_and_hardening.sql
-- Grants least-privilege SELECT/DELETE on rate_limit_bucket to abate_worker for scheduled pruning
-- of expired buckets, and registers the `rate_limit_prune` scheduled job.
-- Note: rate_limit_bucket.bucket_key stores HMAC-SHA256 hashed IPs and actor subjects (never plaintext).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_worker') THEN
    GRANT SELECT, DELETE ON rate_limit_bucket TO abate_worker;
  END IF;
END $$;

INSERT INTO scheduled_job (job_key, description, interval_seconds, enabled, next_run_at)
VALUES (
  'rate_limit_prune',
  'Delete expired rate_limit_bucket rows to bound table growth',
  3600,
  true,
  now()
)
ON CONFLICT (job_key) DO NOTHING;
