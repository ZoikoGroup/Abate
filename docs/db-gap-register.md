# Zoiko Abate — Database Integrity & Gap Register (Plan Section 5)

- **Last Updated:** 2026-12-10
- **Migrations Audited:** `backend/db/init/01-roles.sql` and `backend/db/migrations/0001_roles.sql` through `0096_registration_onboarding_and_intake_role.sql` (`33` ordered migration files)
- **Automated Verification:** `npm --prefix backend run db:audit -- --require-live` (writes `evidence/db-audit-report.json`), `npm --prefix backend run verify-pg -- --require-live`, `npm --prefix backend run test-pg-parity -- --require-live`, `npm --prefix backend run test-explain -- --require-live`

---

## 1. Database Roles & Connection Pools (Section 5.1 + `0094`)

All 11 application/migration roles are created with `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` and verified on live PostgreSQL 16.2 by `01-roles.sql` + `ci.yml` + `db:audit -- --require-live`.

| Role | Pool / Helper (`with-tenant.ts`) | Env Var (`config.ts`) | Privileges & Boundary | Migration Ref | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `abate_migrator` | `migratorPool` / `withMigrator` | `DATABASE_URL_MIGRATOR` | Owns schema DDL and `policy_pack` / `metric_definition` catalog publication; `0091` revoked read policies on `tenant`/`connection` | `01-roles.sql`, `0001`, `0090`, `0091` | **DONE** |
| `abate_app` | `appPool` / `withTenant` / `withPlatform` | `DATABASE_URL_APP` | Web API runtime under `FORCE ROW LEVEL SECURITY` (`app.tenant_id`); ZERO grants on `metric_snapshot`, `disclosure_ledger`, `identity_map` | `01-roles.sql`, `0001`, `0083`, `0084`, `0094` | **DONE** |
| `abate_worker` | `workerPool` / `withWorker` | `DATABASE_URL_WORKER` | Outbox (`SELECT/UPDATE`, aged `PUBLISHED` `DELETE`), `inbox_event`, `dead_letter_event`, `worker_consumer_version`, `async_job`, `ops_active_tenants` (`tenant.id/region/state`); ZERO grants on business/identity/privacy tables | `01-roles.sql`, `0062`, `0080`, `0084`, `0087`–`0089`, `0091`, `0093` | **DONE** |
| `abate_identity` | `identityPool` / `withIdentity` | `DATABASE_URL_IDENTITY` | Isolated pseudonym resolution (`identity_map`) under `FORCE RLS` | `01-roles.sql`, `0081`, `0084` | **DONE** |
| `abate_privacy` | Dedicated privacy role | `01-roles.sql` | Pre-created non-superuser role for privacy migrations (`0082`) | `01-roles.sql`, `0082_phase3_privacy_roles.sql` | **DONE** |
| `abate_protected_compute` | `protectedComputePool` / `withProtectedCompute` | `DATABASE_URL_PROTECTED_COMPUTE` | Reads `work_fact_revision`, writes `metric_snapshot` under `FORCE RLS` | `01-roles.sql`, `0082`, `0084`, `0087` | **DONE** |
| `abate_release_compiler` | `releaseCompilerPool` / `withReleaseCompiler` | `DATABASE_URL_RELEASE_COMPILER` | Reads `metric_snapshot`/`disclosure_ledger`, writes `privacy_decision`/`privacy_release`/`released_artifact` under `FORCE RLS` | `01-roles.sql`, `0082`, `0084`, `0087` | **DONE** |
| `abate_performance` | `performancePool` / `withPerformance` | `DATABASE_URL_PERFORMANCE` | Plane B runtime (`app.write_plane = 'B'`); trigger blocks any mutation of Plane A `hazard.disposition` | `01-roles.sql`, `0070`, `0084`, `0087` | **DONE** |
| `abate_ops` | `opsPool` / `withOps` | `DATABASE_URL_OPS` | De-escalated in `0094`: narrow `security_invoker` views (`ops_active_tenants`, `ops_connector_health`), dead-letter replay, operational kill switches, `tenant_ai_quota_config` read; ZERO grants on `tenant.name`, `connection.contract_id`, `principal`, `platform_audit_event`, or tenant business tables | `01-roles.sql`, `0084`, `0085`, `0087`–`0089`, `0091`, `0094` | **DONE** |
| `abate_platform_admin` | `platformAdminPool` / `withPlatformAdmin` | `DATABASE_URL_PLATFORM_ADMIN` | Dedicated Super Admin pool: column-limited metadata grants on `tenant`, `organization` (root create), `principal`, `effective_membership`, `tenant_sector_setting`, `feature_flag`, `ai_kill_switch`, `platform_user`, `admin_approval_request`, `tenant_ai_quota_config`, `tenant_entitlement`, `access_request` review/prune, append-only `platform_audit_event`; ZERO grants on all 29 tenant business/protected/invitation tables | `01-roles.sql`, `0094`, `0096` | **DONE** |
| `abate_public_intake` | `publicIntakePool` / `withPublicIntake` | `DATABASE_URL_PUBLIC_INTAKE` | Strictly insert-only public intake role (`INSERT` on `access_request`, `email_verification_token`, `demo_request`); ZERO `SELECT`/`UPDATE`/`DELETE` grants anywhere in `public` | `01-roles.sql`, `0096` | **DONE** |

---

## 2. Schema Tables, Views & Row-Level Security Status (Section 5.2–5.3)

| Domain / Group | Tables / Views | RLS / Isolation | Migration Ref | Status | Notes |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **Core Tenancy & Identity** | `tenant`, `organization`, `principal`, `effective_membership`, `idempotency_record`, `audit_event`, `outbox_event` | `ENABLE + FORCE RLS` (`tenant_id = app.tenant_id`), composite FKs | `0010`, `0011`, `0082_rls_guc_fix`, `0084`, `0094` | **DONE** | Verified `0` unforced tenant tables by `db:audit` Query #1 |
| **Async Worker & Dead-Letter** | `inbox_event`, `dead_letter_event`, `worker_consumer_version`, `async_job` | `ENABLE + FORCE RLS` on tenant tables; `SKIP LOCKED` polling + aged `PUBLISHED` prune RLS (`0089`) | `0062`, `0080`, `0085`, `0087`, `0088`, `0089` | **DONE** | Verified on live PG by `test-worker` (`9/9`) & `test-pg-parity` |
| **Ingestion & Work Ledger (B2)** | `source_contract`, `connection`, `watermark`, `ingest_receipt`, `work_fact_revision`, `identity_map`, `correction` | `ENABLE + FORCE RLS`; `identity_map` revoked from `abate_app`; reversible `SUSPENDED`/`RESUMED` + terminal `DISCONNECTED` | `0020`, `0063`, `0081`, `0083`, `0084` | **DONE** | Verified by `test-ingest` (`9/9`) & `test-pg-parity` |
| **Metrics & Privacy Compiler (B3)** | `metric_definition`, `metric_snapshot`, `privacy_decision`, `privacy_release`, `released_artifact`, `disclosure_ledger` | `ENABLE + FORCE RLS`; `metric_snapshot` & `disclosure_ledger` revoked from `abate_app`; zero `contributor_count` column on `released_artifact` | `0030`, `0082_phase3_privacy_roles`, `0083`, `0090` | **DONE** | Engineering DB boundary complete; Privacy Owner method decision (`G-03`) tracked in `open-signoffs.md` |
| **Hazards & Controls (B4)** | `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation` | `ENABLE + FORCE RLS`; version-bound approval + material hash invalidation | `0040`, `0082_rls_guc_fix`, `0084` | **DONE** | Verified by `test-control` (`11/11`, incl. `14×14` state-machine matrix) on live PG |
| **Retention, Jurisdiction & Evidence (B5)** | `policy_pack`, `tenant_policy_binding`, `tenant_sector_setting`, `retention_class`, `legal_hold`, `retention_run`, `deletion_tombstone`, `decision_envelope`, `evidence_package`, `evidence_item`, `rights_request` | `ENABLE + FORCE RLS`; `policy_pack` read-only for `abate_app`; purge guard refuses deletion without tombstone or under legal hold | `0050`, `0051`, `0064`, `0084`, `0086`, `0087` | **PARTIAL** | Schema, RLS, triggers, and purge executor are **DONE** (`test-retention` `13/13` on live PG); synthetic retention floor/ceiling values (`90`/`730` days) await Legal/Data Owner sign-off (`G-07`/`G-21`) |
| **Bounded AI & Actions (B6)** | `ai_use_case`, `ai_run`, `ai_kill_switch`, `tool_catalog`, `action_attempt` | `ENABLE + FORCE RLS` on tenant tables; advisory-locked monthly budget; fencing token + `UNKNOWN_OUTCOME` | `0060`, `0061`, `0084`, `0094` | **DONE** | Verified by `test-ai` (`17/17`, incl. wrong-region refusal) & `test-pg-parity` check #12 |
| **Outcomes & AI Change (B7)** | `outcome_definition`, `outcome_evaluation`, `ai_change_profile`, `ai_workdesign_assessment` | `ENABLE + FORCE RLS`; Plane B role + write-plane guard trigger | `0070`, `0084`, `0087` | **DONE** | Verified by `test-planes` (`9/9`, incl. all 4 outcome families & Phase 3 disclosure tests) on live PG |
| **Ops Views & Platform Governance (`0087`–`0094`)** | `ops_active_tenants` (view), `ops_connector_health` (view), `platform_audit_event`, `platform_user`, `admin_approval_request`, `tenant_ai_quota_config`, `tenant_entitlement`, `tenant_invitation` | Both ops views enforce `security_invoker = true` (`0091`); `tenant_ai_quota_config`, `tenant_entitlement`, `tenant_invitation` enforce `FORCE RLS`; `platform_audit_event` append-only | `0087`, `0088`, `0091`, `0092`, `0093`, `0094` | **DONE** | Verified by `db:audit -- --require-live` (`14/14` = `0` violations), `test-super-admin` (`13/13`), `test-admin-matrix` (`5/5`) |
| **Auth Sessions & Demo Intake (`0095`)** | `auth_session`, `admin_session`, `demo_request`, extended `tenant_invitation` token hashes | `ENABLE + FORCE RLS` on `auth_session`; `abate_platform_admin` scoped grants on `admin_session` & `demo_request`; zero password storage | `0095` | **DONE** | Verified by `test-auth-lifecycle` (`7/7`) & `e2e/auth-lifecycle.spec.ts` on live PG |
| **Registration, Onboarding & Terms (`0096`)** | `access_request`, `email_verification_token`, `terms_version`, `terms_acceptance`, `tenant_onboarding`, `tenant_offboarding_request`, `outcome_definition.id` | `ENABLE + FORCE RLS` on `terms_acceptance`, `tenant_onboarding`, `tenant_offboarding_request`; `abate_public_intake` strictly insert-only; `self_serve_signup` flag OFF | `0096` | **DONE** | Verified by `test-registration-onboarding` (`11/11`) & `e2e/registration-onboarding.spec.ts` on live PG; legal text `PLACEHOLDER_DRAFT` awaits `G-07` |

---

## 3. Triggers, Constraints, Timeouts & Indexes (Section 5.4–5.6)

| Control | Database Object / Mechanism | Migration Ref | Status | Verification |
| :--- | :--- | :--- | :---: | :--- |
| **Append-only audit immutability** | `audit_event_immutable` trigger; `platform_audit_event` append-only trigger + `REVOKE UPDATE, DELETE` | `0010`, `0092`, `0094` | **DONE** | `test-pg-parity` check #5, `db:audit` Query #13 |
| **Approved metric immutability** | `metric_definition_immutable_guard` trigger | `0030`, `0084` | **DONE** | `test-pg-parity` check #5 |
| **Plane B non-contamination guard** | Trigger refusing `hazard.disposition` update when `app.write_plane = 'B'` | `0070`, `0084` | **DONE** | `test-pg-parity` check #6, `test-planes` Test 3 |
| **Work-fact purge & legal-hold guard** | `work_fact_purge_guard` trigger refusing SQL `DELETE` without tombstone or under active `legal_hold` | `0050`, `0084` | **DONE** | `test-retention` Test 9, `test-boundaries` #29 |
| **Composite tenant foreign keys** | Cross-tenant FK constraints (`(tenant_id, id)`) preventing cross-tenant references | `0010`–`0084` | **DONE** | `test-pg-parity` check #9 |
| **Four-eyes DB check constraint** | `chk_four_eyes_distinct_approver` (`approved_by IS NULL OR lower(approved_by) <> lower(requested_by)`) | `0094` | **DONE** | `test-pg-parity` check #17 (case-insensitive `UPDATE` refusal on live PG) |
| **Transaction-local timeouts (Section 5.5)** | `SET LOCAL statement_timeout` & `SET LOCAL lock_timeout` in every pool helper | `with-tenant.ts` | **DONE** | `test-pg-parity` check #16 |
| **Migration runner `CONCURRENTLY` & drift check (`G-24`)** | `-- migrate:no-transaction` flag + `CREATE INDEX CONCURRENTLY` auto-detection; CI idempotent `pg_dump --schema-only` diff | `tools/migrate.ts`, `.github/workflows/ci.yml` | **DONE** | Verified `0` diff lines on live PG 16.2 (`0001..0094` clean + `0001..0083 -> 0094` upgrade) |
| **Hot-path indexes & `EXPLAIN` (`G-25`)** | 8 declared hot-path indexes (`idx_work_fact_*`, `idx_audit_event_tenant_time`, `idx_outbox_event_poll`, `idx_hazard_tenant_disposition`, `idx_disclosure_ledger_tenant_metric`, `idx_privacy_decision_tenant_query`, `idx_async_job_tenant_created`) | `0082_rls_guc_fix`, `0083_manifest_perf_indexes`, `0087` | **PARTIAL** | `test-explain -- --require-live` (`14/14`) passes on seeded live PG 16.2; **pilot-scale (`400k` facts / `1,500` principals) `EXPLAIN` still pending fixed staging host** |

---

## 4. Test Suite -> PostgreSQL Role & Pool Mapping

Confirmed against `backend/src/platform/db/with-tenant.ts` and `backend/tools/*.ts` (when `ABATE_REQUIRE_PG=1`, every suite fails closed if PostgreSQL is unreachable):

| Suite / Command | Primary PostgreSQL Role(s) Connected As | Live PG Status |
| :--- | :--- | :---: |
| `migrate` | `abate_migrator` | **PASS** (`32/32`) |
| `verify-pg -- --require-live` | `abate_migrator`, `abate_app`, `abate_worker`, `abate_identity`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin` | **PASS** (`6/6`) |
| `db:audit -- --require-live` | `abate_migrator` (catalog read -> writes `evidence/db-audit-report.json`) | **PASS** (`14/14`, `0` violations) |
| `test-pg-parity -- --require-live` | All 9 runtime/migrator pools directly (`abate_app`, `abate_worker`, `abate_identity`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin`, `abate_migrator`) | **PASS** (`18/18`) |
| `test-boundaries` | `abate_app`, `abate_worker`, `abate_identity`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops` (fixture seed via `abate_migrator`) | **PASS** (`57/57`) |
| `test-ingest` | `abate_app`, `abate_identity`, `abate_worker` | **PASS** (`9/9`) |
| `test-privacy` (Reconstruction Lab) | `abate_protected_compute`, `abate_release_compiler`, `abate_app`, `abate_worker` (explicit denial check) | **PASS** (`9/9`) |
| `test-control` | `abate_app`, `abate_performance` (Plane B isolation probe) | **PASS** (`11/11`) |
| `test-retention` | `abate_app`, `abate_migrator` (pack publication), `abate_worker` | **PASS** (`13/13`) |
| `test-ai` & `test-ai-evals` | `abate_app`, `abate_ops` (kill switches / quota) | **PASS** (`17/17`, `3/3`) |
| `test-planes` | `abate_app`, `abate_performance` (`app.write_plane = 'B'`) | **PASS** (`9/9`) |
| `test-worker` | `abate_worker` (with `abate_app` seed & `abate_migrator` cleanup) | **PASS** (`9/9`) |
| `test-super-admin` | `abate_platform_admin`, `abate_app` (negative tenant isolation checks), `abate_ops` (negative ops checks) | **PASS** (`13/13`) |
| `test-admin-matrix` | `abate_platform_admin`, `abate_app`, `abate_ops` across `43` routes × `6` actor tiers (`258` matrix assertions) | **PASS** (`5/5`) |
| `test-completion`, `challenge`, `sim-30d`, `check:endpoints` | Full Express API pools (`abate_app`, `abate_worker`, `abate_ops`, `abate_platform_admin`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_identity`) | **PASS** (all green on live PG 16.2) |
| `measure-restore` | `abate_admin` (`POSTGRES_ADMIN_URL` for `pg_dump`/`pg_restore` under `FORCE RLS`) + `abate_app`/`abate_migrator` smoke checks | **PASS** in CI (`pg_dump -Fc` + `pg_restore` verified locally; fixed-host measured timing pending staging) |
| `test-auth-lifecycle` & `test-properties` | `abate_app`, `abate_platform_admin`, `abate_protected_compute`, `abate_release_compiler` | **PASS** (`7/7`, `10/10`) |
| `test-registration-onboarding` | `abate_public_intake` (insert-only), `abate_platform_admin`, `abate_app` | **PASS** (`11/11`) |
| `tests` Playwright + Axe E2E (`57/57`) | Full Express backend (`ABATE_REQUIRE_PG=1`) using all runtime pools | **PASS** (56/56 + new `registration-onboarding.spec.ts`) |
