# ADR-008: Worker Container `DATABASE_URL_APP` Credential, Derived-Copy Retention & Proposed Dedicated Export Role

- **Status:** Proposed (Pending Architecture & Security Owner Review)
- **Date:** 2026-12-22
- **Owners:** Architecture Owner, Security Owner, Privacy Owner

## Context
The Abate background worker (`abate-worker`) originally held only `DATABASE_URL_WORKER` (`abate_worker`), which is intentionally barred from reading tenant business tables (`audit_event`, `evidence_package`, `work_fact_revision`, `organization`).

Two operational workflows now run inside the worker process:
1. **Scheduled Retention Sweeps (`runScheduledRetentionPass`):** Evaluates tenant retention classes, honors legal holds, writes cryptographic tombstones, and purges expired `work_fact_revision` rows and expired derived `tenant_export_artifact` copies.
2. **Asynchronous Tenant Data Exports (`processPendingTenantExports`):** Claims `QUEUED` export jobs (`tenant_export_artifact` via `abate_worker`) and compiles Merkle-verified `AUDIT_LOG` / `EVIDENCE_PACKAGE` bundles inside `withTenant(job.tenantId, ...)` using `abate_app` (`DATABASE_URL_APP`) with `SET LOCAL app.tenant_id = $1`.

## Current Pilot Implementation (In Force Today)
1. **Strict Role Separation Preserved:** `abate_worker` NEVER receives grants on tenant business or protected tables (`metric_snapshot`, `disclosure_ledger`, `identity_map`, `work_fact_revision`, `audit_event`, `evidence_package`). All tenant business reads/writes inside the worker execute strictly through `withTenant(job.tenantId, ...)` on `abate_app` (`DATABASE_URL_APP`) with `FORCE ROW LEVEL SECURITY` scoped to the single `tenant_id` stored on the queued job row.
2. **Defense-in-Depth on Exports:** Every generated export bundle is scanned by `assertSafeExportBundle()` (rejecting `metric_snapshot`, `disclosure_ledger`, `identity_map`, pseudonym tokens `psn_*`, `subject_ref`, and below-floor counts) and bounded by `MAX_EXPORT_BUNDLE_BYTES` (10 MiB) before storage in tenant-prefixed object storage (`t/<tenantId>/exports/<sha256>.json`).
3. **Derived-Copy Deletion Propagation:** `purgeExpiredTenantExports()` runs during scheduled retention sweeps, checks tenant-wide legal holds, writes a content-free cryptographic tombstone (`deletion_tombstone`), deletes the object-store bytes (verified in S3 mode via `backend/tools/test-s3-exports.ts`), and removes the expired `tenant_export_artifact` row.

## Security Tradeoff & Blast Radius
Because the combined `abate-worker` container currently holds both `DATABASE_URL_WORKER` and `DATABASE_URL_APP` (plus object-store credentials), a remote code execution compromise of the worker process would have the same tenant-scoped database reach as `abate-backend` (`abate_app` can enter any tenant's RLS context via `SET LOCAL app.tenant_id`, though it remains strictly barred from `abate_protected_compute`, `abate_identity`, `abate_release_compiler`, `abate_platform_admin`, and `abate_migrator`).

---

## Proposed Hardening Option: Dedicated Export Role (`abate_export_worker`) & Separate Pool
> **Status:** Proposal only — **NOT applied yet**. Pending Security Owner decision on whether to accept `abate_app` in the pilot worker container or adopt the dedicated `abate_export_worker` role before pilot launch.

### 1. Dedicated Pool & Runtime Split
- Add a separate PostgreSQL pool `exportPool` backed by `DATABASE_URL_EXPORT` (connecting as `abate_export_worker`), used **exclusively** by `executeQueuedTenantExport` and `purgeExpiredTenantExports` via `withExportTenant(tenantId, fn)` (`BEGIN; SELECT set_config('app.tenant_id', $1, true); ...`).
- Deploy two disjoint worker containers so no single process holds both outbox and export credentials:
  - `abate-worker-outbox` (`DATABASE_URL_WORKER` + `DATABASE_URL_OPS` only): outbox delivery, DLQ, `rate_limit_prune`, `token_and_session_cleanup`, `connector_freshness_check`.
  - `abate-worker-exports` (`DATABASE_URL_EXPORT` + object-store credentials only): `processPendingTenantExports` and `purgeExpiredTenantExports`.

### 2. Minimum Grant Matrix for `abate_export_worker`
| Table | Grants | Why |
| --- | --- | --- |
| `audit_event` | `SELECT`, `INSERT` | Read tenant audit trail for `AUDIT_LOG` export + append export audit event (NO `UPDATE`, NO `DELETE`) |
| `evidence_package`, `evidence_item` | `SELECT` | Read tenant evidence manifests for `EVIDENCE_PACKAGE` export |
| `released_artifact` | `SELECT` | Read already-released cohort artifacts referenced by packages (never `metric_snapshot` or `disclosure_ledger`) |
| `legal_hold` | `SELECT` | Verify active tenant-wide legal holds before purging expired exports |
| `tenant_export_artifact` | `SELECT`, `UPDATE`, `DELETE` | Transition `QUEUED -> RUNNING -> COMPLETED/FAILED` and remove expired rows during purge |
| `deletion_tombstone` | `INSERT`, `SELECT` | Append `TENANT_EXPORT` tombstone before deleting S3 bytes |
| `metric_snapshot`, `disclosure_ledger`, `identity_map`, `work_fact_revision`, `principal`, `effective_membership`, `auth_session`, `email_verification_token` | **NONE (explicitly revoked)** | Protected measurement, identity, raw work facts, and auth tables remain physically unreachable |

### 3. Proposed SQL Migration (`0108_export_worker_role.sql` — Draft Only, Not Applied)
```sql
-- Proposed only: requires Security Owner approval before adding to backend/db/migrations/
-- Role created in backend/db/init/01-roles.sql:
--   CREATE ROLE abate_export_worker LOGIN PASSWORD 'export_worker_pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM abate_export_worker;
GRANT USAGE ON SCHEMA public TO abate_export_worker;

GRANT SELECT, INSERT ON audit_event TO abate_export_worker;
GRANT USAGE, SELECT ON SEQUENCE audit_event_id_seq TO abate_export_worker;
GRANT SELECT ON evidence_package, evidence_item, released_artifact, legal_hold TO abate_export_worker;
GRANT SELECT, UPDATE, DELETE ON tenant_export_artifact TO abate_export_worker;
GRANT SELECT, INSERT ON deletion_tombstone TO abate_export_worker;
```

### 4. Planned Live-PostgreSQL Verification (When Approved)
1. `backend/tools/db-audit.ts`: Assert `abate_export_worker` has `rolsuper=false`, `rolbypassrls=false`, owns zero tables, has **zero** privileges on `metric_snapshot`, `disclosure_ledger`, `identity_map`, `work_fact_revision`, `auth_session`, and has strictly append-only (`SELECT, INSERT`) privileges on `audit_event`.
2. `backend/tools/test-pg-parity.ts`: Run live-PG isolation proof as `abate_export_worker` confirming:
   - Missing `app.tenant_id` returns `0` rows (fail closed under `FORCE RLS`).
   - Tenant A context cannot read Tenant B `audit_event`, `evidence_package`, or `tenant_export_artifact`.
   - `SELECT` on `metric_snapshot`, `disclosure_ledger`, `identity_map`, and `work_fact_revision` throws PostgreSQL `42501 permission denied`.
   - `UPDATE`/`DELETE` on `audit_event` throws PostgreSQL `42501 permission denied`.
