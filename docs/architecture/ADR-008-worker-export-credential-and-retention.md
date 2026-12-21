# ADR-008: Worker Container `DATABASE_URL_APP` Credential & Derived-Copy Export Retention

- **Status:** Proposed (Pending Architecture & Security Owner Review)
- **Date:** 2026-12-21
- **Owners:** Architecture Owner, Security Owner, Privacy Owner

## Context
The Abate background worker (`abate-worker`) originally held only `DATABASE_URL_WORKER` (`abate_worker`), which is intentionally barred from reading tenant business tables (`audit_event`, `evidence_package`, `work_fact_revision`, `organization`).

Two operational workflows now run inside the worker process:
1. **Scheduled Retention Sweeps (`runScheduledRetentionPass`):** Evaluates tenant retention classes, honors legal holds, writes cryptographic tombstones, and purges expired `work_fact_revision` rows and expired derived `tenant_export_artifact` copies.
2. **Asynchronous Tenant Data Exports (`processPendingTenantExports`):** Claims `QUEUED` export jobs (`tenant_export_artifact` via `abate_worker`) and compiles Merkle-verified `AUDIT_LOG` / `EVIDENCE_PACKAGE` bundles inside `withTenant(job.tenantId, ...)` using `abate_app` (`SET LOCAL app.tenant_id = $1`).

## Decision
1. **Strict Role Separation Preserved:** `abate_worker` NEVER receives grants on tenant business or protected tables (`metric_snapshot`, `disclosure_ledger`, `identity_map`, `work_fact_revision`, `audit_event`, `evidence_package`). All tenant business reads/writes inside the worker execute strictly through `withTenant(job.tenantId, ...)` on `abate_app` (`DATABASE_URL_APP`) with `FORCE ROW LEVEL SECURITY` scoped to the single `tenant_id` stored on the queued job row.
2. **Defense-in-Depth on Exports:** Every generated export bundle is scanned by `assertSafeExportBundle()` (rejecting `metric_snapshot`, `disclosure_ledger`, `identity_map`, pseudonym tokens `psn_*`, `subject_ref`, and below-floor counts) and bounded by `MAX_EXPORT_BUNDLE_BYTES` (10 MiB) before storage in tenant-prefixed object storage (`t/<tenantId>/exports/<sha256>.json`).
3. **Derived-Copy Deletion Propagation:** `purgeExpiredTenantExports()` runs during scheduled retention sweeps, checks tenant-wide legal holds, writes a content-free cryptographic tombstone (`deletion_tombstone`), deletes the object-store bytes, and removes the expired `tenant_export_artifact` row.

## Security Tradeoff & Blast Radius
Because the combined `abate-worker` container holds both `DATABASE_URL_WORKER` and `DATABASE_URL_APP` (plus object-store credentials), a remote code execution compromise of the worker process would have the same tenant-scoped database reach as `abate-backend` (still barred from `abate_protected_compute`, `abate_identity`, `abate_platform_admin`, and `abate_migrator`, and still constrained by PostgreSQL `FORCE RLS` per transaction).

## Planned Post-Pilot Mitigation
Split `abate-worker` into two independently deployed containers with disjoint credentials:
- `abate-worker-outbox` (`DATABASE_URL_WORKER` + `DATABASE_URL_OPS` only): outbox delivery, DLQ, `rate_limit_prune`, `token_and_session_cleanup`, `connector_freshness_check`.
- `abate-worker-tenant-jobs` (`DATABASE_URL_APP` + object store only): `retention_sweep` and `processPendingTenantExports`.
