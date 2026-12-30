# Zoiko Abate — Phase 0 to 8 Audit (`docs/audit.md`)

- **Audit Date:** 2026-12-30
- **Repository:** `c:\Users\aparaziitha nitta\Abate`
- **Stack Note:** The implementation guides in `docs/reference/` describe a Next.js App Router + Node worker stack, whereas the actual repository uses **React + Vite + TypeScript** (`frontend/`) and **Express + TypeScript** (`backend/`) with **PostgreSQL 16** (`backend/db/migrations/`). Per the brief, the existing stack is preserved.
- **Database Environment Note:** Local Docker Desktop / PostgreSQL (`127.0.0.1:5432`) is offline in this workstation environment. Static SQL migration audit (`db:audit`) and all in-memory parity suites (`memDb`) were executed and verified on `2026-12-30`; live PostgreSQL 16.2 execution runs in `.github/workflows/ci.yml`.

---

## Status Legend
- **DONE:** Implemented and verified by automated tests/checks on current working tree.
- **PARTIAL:** Implemented in part, or verified only in `memDb` / static audit pending live PostgreSQL / staging / human sign-off.
- **MISSING:** Not yet implemented.
- **BROKEN:** Failing build, lint, or test.

---

## Phase 0 — Foundation, Repository, CI, Roles, Fixtures, Decisions

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Monorepo layout (`backend/`, `frontend/`, `tests/`, `infra/`, `ops/`, `docs/`) | **DONE** | Root workspace structure; `package.json` |
| Pinned dependencies & lockfiles | **DONE** | `backend/package-lock.json`, `frontend/package-lock.json`, `tests/package-lock.json`, `.nvmrc`, `backend/Dockerfile`, `frontend/Dockerfile` |
| Separate database roles (`abate_migrator` vs `abate_app` + 9 least-privilege roles) | **DONE** | `backend/db/init/01-roles.sql`, `backend/db/migrations/0001_roles.sql`, `0084_completion_roles_rls_constraints.sql`, `0094_platform_admin_role_and_governance.sql`, `0096_registration_onboarding_and_intake_role.sql` |
| Task runner (`bootstrap`, `migrate`, `seed-demo`, `test-fast`, `test-boundaries`, `demo-cycle`) | **DONE** | `backend/package.json`, `backend/tools/bootstrap.ts`, `migrate.ts`, `seed-demo.ts`, `test-fast.ts`, `test-boundaries.ts`, `demo-cycle.ts` |
| Module boundary lint, wording lint, sector-neutrality lint | **DONE** | `npm --prefix backend run lint:boundaries` (239 files, 0 violations), `lint:wording` (261 files, 0 violations), `lint:sector-neutrality` (238 files) |
| OpenAPI 3.1 contract registry & typed client sync | **DONE** | `backend/src/contracts/openapi.ts`, `docs/openapi.json`, `frontend/src/api/openapi.generated.ts` (`generate:openapi -- --check`: 199 paths, 195 client call sites, 0 drift) |
| CI pipeline & CODEOWNERS | **DONE** | `.github/workflows/ci.yml`, `CODEOWNERS`, `.github/CODEOWNERS` |
| Synthetic fixtures (`ABATE-GOLDEN-01`) & fixed clock | **DONE** | `backend/src/fixtures/seed.ts`, `backend/tools/seed-demo.ts` |

---

## Phase 1 — Tenancy, Identity, Authorization, Audit, Idempotency & Outbox

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Tenant, principal, organization & effective membership schema + Forced RLS | **DONE** | `backend/db/migrations/0010_foundation.sql`, `backend/tools/db-audit.ts` |
| Transaction-local `withTenant` context (fail-closed, pool-reuse safe) | **DONE** | `backend/src/platform/db/with-tenant.ts`, `test-boundaries` (58/58 PASS) |
| OIDC / JWKS authentication, MFA/step-up (`auth_time` / RFC 8176), CSRF & separate login screens | **DONE** | `backend/src/platform/oidc.ts`, `backend/src/routes/auth.ts`, `frontend/src/components/LoginScreen.tsx`, `TenantSelectScreen.tsx`, `AccessDeniedScreen.tsx`, `SessionExpiredScreen.tsx`, `test-auth-lifecycle` (8/8 PASS) |
| Single RBAC permission registry (`authorize()`) | **DONE** | `backend/src/domains/tenant/auth.ts`, `test-admin-matrix` (5/5 PASS, 258 assertions), `test-super-admin` (13/13 PASS) |
| Append-only `audit_event`, `idempotency_record`, `outbox_event` + worker + `inbox_event` | **DONE** | `backend/db/migrations/0011_reliability.sql`, `backend/src/platform/command.ts`, `backend/src/worker/daemon.ts`, `test-worker` (9/9 PASS) |
| Safe error responses (404 parity on foreign tenant, no leaked counts/SQL) | **DONE** | `backend/src/platform/errors.ts`, `test-boundaries` (58/58 PASS), `frontend/src/components/StateView.tsx` |

---

## Phase 2 — Ingestion Without Overcollection & Work-State Ledger

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Versioned `source_contract` & strict `.strict()` Zod validation (no unknown/forbidden fields) | **DONE** | `backend/src/contracts/ingest.ts`, `backend/src/domains/ingest/ingest-batch.ts`, `test-ingest` (9/9 PASS) |
| Tenant-scoped HMAC pseudonyms & isolated `identity_map` | **DONE** | `backend/src/domains/work/pseudonym.ts`, `backend/tools/db-audit.ts`, `test-fast` (`Review 1(c)` PASS) |
| Atomic commit of `ingest_receipt` + `work_fact_revision` + `outbox_event` + `watermark` | **DONE** | `backend/src/domains/ingest/ingest-batch.ts`, `test-ingest` (9/9 PASS) |
| Connection lifecycle (`ACTIVE`, `PAUSED`, `SUSPENDED`, `RESUMED`, `DISCONNECTED`/`REVOKED`) & freshness | **DONE** | `backend/src/domains/ingest/connections.ts`, `backend/src/routes/ingest.ts`, `frontend/src/components/Tabs/workspace/ConnectionsPanel.tsx`, `IngestionHistoryPanel.tsx`, `WorkLedgerPanel.tsx` |
| Backfill refusal on `PAUSED` / `SUSPENDED` & one-time credential redaction | **DONE** | `backend/src/domains/ingest/connections.ts`, `backend/src/platform/command.ts`, `test-fast` (33/33 PASS) |

---

## Phase 3 — Deterministic Measurement & Privacy Release

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Immutable `metric_definition` registry (`DRAFT` -> `APPROVED`) | **DONE** | `backend/db/migrations/0030_metrics.sql`, `backend/src/domains/privacy/`, `test-fast` (`Order B Phase 3` PASS) |
| Pure interval arithmetic (`union`, `intersect`, `minutes`, `boundaryIntrusionShare`) & 5 quality states | **DONE** | `backend/src/domains/measure/intervals.ts`, `boundary-intrusion.ts`, `docs/data-check.md` |
| Separate DB grants (`abate_protected_compute`, `abate_release_compiler`, `abate_app` revoked from protected tables) | **DONE** | `backend/db/migrations/0031_protected_grants.sql`, `backend/tools/db-audit.ts` |
| Race-safe Privacy Release compiler (tenant advisory lock, `n >= 10`, window, overlap `< 5`, residual, disclosure ledger) | **DONE** | `backend/src/domains/privacy/compile-release.ts`, `test-privacy` (11/11 PASS), `test-properties` (10/10 PASS) |
| Single read path (`getRelease`) across dashboard, API, CSV export & AI | **DONE** | `backend/src/domains/privacy/get-release.ts`, `frontend/src/components/Tabs/analytics/PrivacyReleasePanel.tsx`, `frontend/src/components/CohortResult.tsx` |
| Privacy Owner written decision on deterministic suppression vs calibrated noise (`G3`) | **PARTIAL** | Engineering labs PASS; awaiting Privacy Owner written sign-off in `docs/governance/open-signoffs.md` |

---

## Phase 4 — Hazard, Cause, Control, Approval & Verification Workflow (Plane A)

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Three separate states (`intervention.state`, `evaluation.outcome`, `hazard.disposition`) | **DONE** | `backend/db/migrations/0040_risk_control.sql`, `backend/src/domains/control/state-machine.ts`, `test-control` (12/12 PASS) |
| Version-bound approval (`materialHash` invalidates old approvals on material edits; `If-Match` & `Idempotency-Key`) | **DONE** | `backend/src/domains/control/`, `backend/src/routes/control.ts`, `test-control` (12/12 PASS) |
| Manual implementation receipts, pinned verification plan, transfer-of-risk detection & series-break flag | **DONE** | `backend/src/routes/control.ts`, `frontend/src/components/Tabs/HazardControlTab.tsx`, `hazards/*.tsx` |
| Evidence package export for one cycle | **DONE** | `backend/src/routes/lifecycle.ts`, `frontend/src/components/Tabs/hazards/HazardEvidenceExportCard.tsx` |

---

## Phase 5 — Governance, Evidence, Jurisdiction Packs & Lifecycle

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Versioned `policy_pack`, `tenant_policy_binding`, deterministic `resolvePolicy`, `decision_envelope` | **DONE** | `backend/db/migrations/0050_governance.sql`, `backend/src/domains/lifecycle/` |
| Sector-neutral core + Legal sector pack (`sector-legal`) & other sector packs | **DONE** | `backend/src/domains/lifecycle/sector.ts`, `sector-pack.ts`, `frontend/src/components/Tabs/SectorPackTab.tsx`, `lint:sector-neutrality` |
| Evidence manifest, SHA-256 + Merkle verification, standalone CLI verifier & browser WebCrypto verifier | **DONE** | `backend/tools/verify-evidence.ts` (3/3 PASS), `frontend/src/components/Tabs/AuditVerifierTab.tsx`, `tests/e2e/audit-verifier.spec.ts` |
| Evidence package supersession UI & `CorrectionBanner` | **DONE** | `frontend/src/components/Tabs/AuditVerifierTab.tsx`, `CorrectionBanner.tsx`, `tests/e2e/audit-verifier.spec.ts` |
| Retention classes, legal holds, subject erasure (`tombstone`), restore reconciliation | **DONE** | `backend/src/domains/lifecycle/`, `backend/tools/reconcile-after-restore.ts`, `test-retention` (14/14 PASS) |
| Product Owner sector scope decision (`G5`) & legal/DPO retention sign-offs (`G9`) | **PARTIAL** | Engineering complete; awaiting named human approvals in `docs/governance/open-signoffs.md` |

---

## Phase 6 — Bounded AI & Safe Action Execution

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| `ai_use_case` registry, budgets, independent kill switches (`use_case`, `model`, `provider`, `tool`, `all_ai`) | **DONE** | `backend/db/migrations/0060_ai.sql`, `backend/src/domains/ai/`, `backend/src/routes/ai-actions.ts`, `test-ai` (20/20 PASS) |
| Released-evidence-only retrieval, structural prompt separation, output validators (schema, citation, numeric fidelity, prohibited inference) | **DONE** | `backend/src/domains/ai/`, `test-ai` (20/20 PASS), `test-ai-evals` (100% score, 0 safety failures) |
| Action broker (`grant`, `action_attempt` fencing, `UNKNOWN_OUTCOME` reconciliation, SSRF-hardened `HttpActionProvider` off by default) | **DONE** | `backend/src/domains/actions/`, `frontend/src/components/Tabs/BoundedAiTab.tsx`, `frontend/src/components/AiPanel.tsx` |

---

## Phase 7 — Work-Design Outcomes & AI-Change Assessment (Plane B)

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| Feature-flagged `outcome_definition` (`outcome_class` immutable), `outcome_evaluation` (`plane = 'B'`), `ai_change_profile`, `ai_workdesign_assessment` | **DONE** | `backend/db/migrations/0070_outcomes_ai_change.sql`, `backend/src/domains/performance/`, `backend/src/domains/aichange/`, `backend/src/routes/planes.ts` |
| Two-plane separation (separate write commands, `abate_performance` DB role, `assert_plane_a` trigger, boundary lint) | **DONE** | `backend/tools/lint-boundaries.ts` (0 violations), `test-planes` (11/11 PASS) |
| Separate UI views & plane labels (`Risk assurance` vs `Work-design outcome`) + 8-stage AI-change tracker | **DONE** | `frontend/src/components/Tabs/OutcomesAiChangeTab.tsx`, `outcomes/OutcomesPlaneBPanel.tsx`, `AiChangeAssessmentPanel.tsx`, `outcomes-stage9.test.tsx` (5/5 PASS) |

---

## Phase 8 — Hardening, Recovery, Monitoring & Release Decision

| Item | Status | Proof (File Path / Test / Command) |
| :--- | :---: | :--- |
| SLO manifest, Prometheus metrics, 6-category alerts, runbooks | **DONE** | `ops/slo-manifest.v1.yaml`, `ops/`, `docs/runbooks/`, `test-slo` (9/9 PASS) |
| 5-kill-switch drill, incident exercise, key-rotation rehearsal, SBOM | **DONE** | `backend/tools/drill-kill-switches.ts` (5/5 PASS), `run-incident-exercise.ts`, `rehearse-key-rotation.ts` (5/5 PASS), `evidence/sbom.json` |
| Release Evidence Dossier (`READY FOR REVIEW`, P0=0, 16/16 suites) | **DONE** | `evidence/release-dossier.json`, `frontend/public/release-dossier.json` (hash `5296876d...`) |
| Fixed staging host measured SLO & PITR restore (`G7`), external challenge (`G8`), Release Authority signature (`G10`) | **PARTIAL** | Engineering tooling complete; awaiting staging execution (`infra/run-staging-evidence.sh`), `evidence/external-challenge-report.json`, and human `sign-dossier` |
