# Zoiko Abate — Database Audit Report

**Date:** 2026-12-29  
**Branch:** `Aditya` @ `4850ac0` (+ local hardening)

## 1. Schema, Migrations & Roles
- **Migrations (`backend/db/migrations/`):** Ordered SQL migrations `0001_roles.sql` through `0110_email_webhook_replay.sql`.
- **Migration Runner Hardening (`backend/tools/migrate.ts`):** Enforces strict `/^\d{4}_.+\.sql$/` filename filtering so draft files (such as `docs/architecture/draft-0111_export_worker_role.sql`) cannot be applied or checksum-locked.
- **Least-Privilege Roles & Forced RLS:** 11 non-superuser `NOBYPASSRLS` runtime roles (`abate_migrator`, `abate_app`, `abate_worker`, `abate_identity`, `abate_privacy`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin`, `abate_public_intake`) with `ENABLE` / `FORCE ROW LEVEL SECURITY` and transaction-local tenant context (`withTenant`).

## 2. Local vs Live PostgreSQL Verification Note
- Local Docker daemon and PostgreSQL (`127.0.0.1:5432`) were offline in this environment; all local suites ran against the in-memory parity engine (`ABATE_REQUIRE_PG=0`).
- Live PostgreSQL 16.2 verification (`migrate`, `db:audit -- --require-live`, `test-pg-parity -- --require-live`, `verify-pg -- --require-live`, `test-explain -- --require-live`, `measure-pg-restore`, `rehearse:pitr`) executes in `.github/workflows/ci.yml` and on the staging host.
