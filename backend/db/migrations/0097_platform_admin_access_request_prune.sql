-- 0097_platform_admin_access_request_prune.sql
-- Additive migration granting DELETE on access_request and email_verification_token
-- to abate_platform_admin for DPO short-retention pruning of expired unapproved requests.
-- Migration 0096 remains untouched to preserve applied checksums on persistent databases.
-- abate_public_intake remains strictly INSERT-only.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'abate_platform_admin') THEN
    GRANT DELETE ON access_request TO abate_platform_admin;
    GRANT DELETE ON email_verification_token TO abate_platform_admin;
  END IF;
END $$;
