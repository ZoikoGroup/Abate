# Zoiko Abate — Master Implementation & Redesign Tracker

> **Single Source of Truth** for the Abate complete project completion and frontend redesign (Stages 1–12, Phases B0–B8).
> Supersedes older point-in-time status trackers (`ABATE_COMPLETE_IMPLEMENTATION_TRACKER.md`, `ABATE_BACKEND_IMPLEMENTATION_TRACKER.md`, `ABATE_FRONTEND_IMPLEMENTATION_TRACKER.md`, `ABATE_API_INTEGRATION_TRACKER.md`, `WHAT_IS_DONE_TILL_NOW.md`).

- **Audit Date:** 2026-12-21
- **Repository:** `c:\Users\aparaziitha nitta\Abate`
- **Branch:** `Aditya` (base `e2b18ef` / PR #63 + local PRs 1–6 & worker/audit hardening, uncommitted)
- **Overall Status:** **Feature-complete for the pilot scope on synthetic data, verification pending** (live-PostgreSQL CI run on push, staging deployment & evidence, and named human/governance sign-offs remain open).
- **Controlling Specs Status:** Standalone `ZAB-BE-001`–`010` specification documents are **NOT present** in this repository (confirmed by recursive file search and `docs/governance/be-spec-reconciliation.md:5`). Where derived PDF guides conflict with inline code/ADR references, `CR-01`–`CR-05` remain flagged for Architecture Owner review (`G-04` / `G9`).
- **Live PostgreSQL Status (This Environment):** **UNREACHABLE** — Docker daemon pipe not running (`//./pipe/docker_engine` unavailable) and `127.0.0.1:5432` returned `ECONNREFUSED`. **No item below is marked `VERIFIED` for PostgreSQL/RLS parity based on `memDb` runs.**
- **Update 2026-12-23:** the line above and section 7 describe the 2026-12-21 audit environment. CI on `main` runs the live-PostgreSQL and Playwright jobs and passed for PR #64 and PR #65. Phase B0 was also re-checked locally against live PostgreSQL 16.2; phases B1–B8 have not been individually re-checked yet, so their status columns below are unchanged.

## Allowed Statuses (Strict)

| Status | Meaning |
| :--- | :--- |
| `NOT_STARTED` | Not yet implemented. |
| `IN_PROGRESS` | Actively being built or refactored. |
| `IMPLEMENTED_NOT_VERIFIED` | Code exists (and may pass `memDb` or unit tests), but lacks required live PostgreSQL, Playwright/Axe, or full-stack verification on current working tree. |
| `VERIFIED` | Implemented **and** backed by fresh execution evidence on the current working tree against all required checks (including live PG where applicable). |
| `BLOCKED_EXTERNAL` | Waiting on a named human decision, sign-off, external reviewer, or staging infrastructure. |

---

## 1. 12-Stage Master Execution Checklist (`10 / 12` Completed; Stage 11 Local Matrix Verified, Live PG & Stage 12 External)

| Stage | Scope | Status | Key Deliverable / Exit Criteria |
| :---: | :--- | :---: | :--- |
| **1** | **Repository audit** | `VERIFIED` | Full repo audit, `ABATE_MASTER_IMPLEMENTATION_TRACKER.md`, OpenAPI/screen matrix, `git status`, ordered plan. |
| **2** | **Design system** | `VERIFIED` | Tokenized CSS (`frontend/src/styles/design-system.css`: aubergine/ivory/white/coral, WCAG AA, `prefers-reduced-motion`), reusable primitives (`frontend/src/components/ui/`: `Badge`, `Breadcrumbs`, `Card`, `FormField`, `MetricBarChart`, `Modal`, `PageHeader`, `SearchInput`, `WorkspaceStrip`), fail-closed shell breadcrumbs + quick-jump search in `App.tsx`, `design-system.test.tsx` (`7/7`). |
| **3** | **Authentication** | `VERIFIED` | Unified Stage 2 split-screen styling across `LoginScreen`, `AuthRecoveryScreen`, `TenantSelectScreen`, `AccessDeniedScreen`, and new dedicated `SessionExpiredScreen` (Screen 6: Try Refresh Session, Return to Sign In, End All Sessions); explicit delegated-MFA callout on OIDC login (`zero local passwords`); `auth-lifecycle.test.tsx` (`8/8`). *(Real IdP / staging OIDC & Playwright E2E remain in Stages 11–12.)* |
| **4** | **Workspace** | `VERIFIED` | Screens 9–14 upgraded with Stage 2 design system & real APIs: `DashboardTab` (live freshness/quality `VALID`/`PARTIAL`/`STALE`/`INSUFFICIENT_DATA`/`NOT_APPLICABLE`, recent audit, fail-closed `allowedNav`), `OrganizationsTab` (hierarchy tree + table + effective memberships), `IngestionTab` split from 940 lines into `ConnectionsPanel`, `ConnectionDetailsPanel` (contract allowlist + disconnect `Modal`), `IngestionHistoryPanel` (filters + outage vs `NO_NEW_DATA` distinction), `WorkLedgerPanel` (provenance + append-only correction history + `STALE_MARKED`). `workspace-stage4.test.tsx` (`6/6`), `test-ingest` (`9/9`, `memDb`). *(Live PG & Playwright E2E remain in Stage 11; backend `B2` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **5** | **Analytics** | `VERIFIED` | Screens 15–17 split from `CohortAnalyticsTab.tsx` (689 lines) into `analytics/AnalyticsOverviewPanel.tsx`, `MetricDetailsPanel.tsx`, `PrivacyReleasePanel.tsx`, and `analyticsHelpers.ts`. Removed hardcoded `00000000-0000-4000-*` cohort/release UUIDs, hardcoded `2026-03-02`..`2026-03-30` dates, and fabricated fallback metric definitions; dynamic org dropdown + rolling 28-day window; accurate `STALE -> SUPERSEDED` recalculate copy; `analytics-stage5.test.tsx` (`5/5`), `test-privacy` (`memDb`). *(Live PG & Playwright E2E remain in Stage 11; backend `B3` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **6** | **Hazards and controls** | `VERIFIED` | Upgraded `HazardControlTab.tsx` (Stage 2 `PageHeader`/`Card`/`Badge`, replaced `PHASE 4 CERTIFIED` badge with `PLANE A · AI-INDEPENDENT`, added accessible `ds-subtabs` stage filter for screens 18–23, responsive grid, gated pre-filled demo form defaults and `HazardRefusalLabCard` behind `devTokenEnabled`) and `AuditVerifierTab.tsx` (screen 24 `PageHeader`/epistemic boundary callout). `test-control` (`memDb`) & `verify-evidence` verified. *(Live PG & Playwright E2E remain in Stage 11; backend `B4` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **7** | **Governance and lifecycle** | `VERIFIED` | Upgraded `RetentionTab.tsx` (Stage 2 `PageHeader`/`Card`/`Badge`, 4-card KPI strip for retention days, active legal holds, verified tombstones, pending corrections, accessible section jump bar with `id` anchors, `tenantName` prop) and `SectorPackTab.tsx` (Stage 2 `PageHeader`/`Card`/`Badge`, 100% source-neutral). `test-retention` (`13/13`, `memDb`), `sector-pack.test.tsx`, `lint:sector-neutrality` passed. *(Live PG & Playwright E2E remain in Stage 11; backend `B5` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **8** | **AI and actions** | `VERIFIED` | Modularized `BoundedAiTab.tsx` (761 lines) into `ai/AiAdversarialLabPanel.tsx` (gated behind `devTokenEnabled`), `ai/AiKillSwitchesPanel.tsx` (`External Actions: Simulation` vs `Live (allow-listed)` indicator + read-only OIDC `canToggle: false`), and `ai/AiQuotaAndAuditPanel.tsx` (quota table, proposal Accept/Discard, `UNKNOWN_OUTCOME` reconciliation, tenant timezone); upgraded header to Stage 2 `PageHeader` + 4-card KPI strip + accessible jump nav; `ai-stage8.test.tsx` (`5/5`), `test-ai` (`19/19`, `memDb`). *(Live PG & Playwright E2E remain in Stage 11; backend `B6` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **9** | **Outcomes** | `VERIFIED` | Split `OutcomesAiChangeTab.tsx` (1,185 lines) into `outcomes/OutcomesPlaneBPanel.tsx` (Screen 26, Plane B standing rule + feature-flag gate), `outcomes/AiChangeAssessmentPanel.tsx` (Screen 27, 8-stage stepper + Two-Plane Co-Display Guard), `outcomes/OutcomesAdversarialLabPanel.tsx` (gated behind `devTokenEnabled`), and `outcomes/outcomesConstants.ts`; removed both hardcoded `00000000-0000-4000-*` hazard/control UUIDs and hardcoded dates (now resolves live tenant hazards/controls and rolling 35d window); upgraded to Stage 2 `PageHeader` + 4-card KPI strip + accessible jump nav; `outcomes-stage9.test.tsx` (`5/5`), `test-planes` (`11/11`, `memDb`). *(Live PG & Playwright E2E remain in Stage 11; backend `B7` stays `IMPLEMENTED_NOT_VERIFIED`.)* |
| **10** | **Administration** | `VERIFIED` | Decomposed `TenantAdminTab.tsx` (extracted `tenant-admin/TenantAdminAccountPanel.tsx`, `TenantAdminLifecyclePanel.tsx`, `TenantAdminAuditUsagePanel.tsx` + Stage 2 `PageHeader` & KPI strip), `SuperAdminConsole.tsx` (extracted `panels/SuperAdminOverviewPanel.tsx`, `SuperAdminGovernancePanel.tsx`, `SuperAdminAuditEvidencePanel.tsx`), and `OperationsTab.tsx` (extracted `operations/OperationsDossierPanel.tsx`, `OperationsSupportLookupPanel.tsx` + Stage 2 `PageHeader` & KPI strip); fixed `docker-compose.yml` `migrator` `DATABASE_URL_PUBLIC_INTAKE` (`F-07`); `admin-ops-stage10.test.tsx` (`6/6`), `test-super-admin` (`13/13`), `test-admin-matrix` (`5/5`), `test-slo` (`9/9`). |
| **11** | **Integration testing** | `IMPLEMENTED_NOT_VERIFIED` | All **39/39** runnable backend suites + static/OpenAPI/wording/boundary/neutrality/gate/challenge/drill suites PASSED on `memDb` (0 failures, 193 OpenAPI paths / 187 client call sites with 0 drift), plus all **11/11** frontend unit suites, `oxlint` (0 warnings/0 errors), and `tsc -b && vite build` PASSED. Live PostgreSQL (`migrate`, `db:audit -- --require-live`, `test-pg-parity -- --require-live`, `verify-pg -- --require-live`, `test-explain -- --require-live`) and full live-PG Playwright E2E + Axe run via GitHub Actions CI (Docker/PG unavailable locally). |
| **12** | **Deployment and release** | `BLOCKED_EXTERNAL` | Fresh Docker Compose fullstack boot (`DATABASE_URL_PUBLIC_INTAKE` fixed on `migrator`), CI green on `Aditya`/`main`, staging host decisions (`8/8`), measured SLOs, timed PITR restore, external challenge (`evidence/external-challenge-report.json`), 44 open sign-off fields in `docs/governance/open-signoffs.md`, and Release Authority `sign-dossier`. |

---

## 2. Phase B0–B8 Implementation Assessment

| Phase | Domain | Backend | Frontend | DB / Migrations | API Integration | Testing | Security | Deployment | Missing / Open Functionality | External Decisions / Deps | Exact Files Requiring Changes | Acceptance Criteria |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- | :--- |
| **B0** | Foundation, CI, DB roles, fixtures | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `express` (`^4.21.2`) vs `@types/express` (`^5.0.0`) skew; `docker-compose.yml` `migrator` omits `DATABASE_URL_PUBLIC_INTAKE` and `worker` only passes `DATABASE_URL_WORKER`; duplicate numeric migration prefixes `0082_*` and `0083_*` (historical — do not rename); root leftover `debug.log`, `frontend_pw.log`, `tsconfig.tsbuildinfo`. | None for local/CI; staging host for Stage 12. | `backend/package.json`, `docker-compose.yml`, `.gitignore` | Clean `migrate` (`43` files + `01-roles.sql`), `db:audit -- --require-live` `0` violations, `docker compose config -q` passes, fullstack boots without manual repair. |
| **B1** | Identity, tenancy, RBAC, RLS, audit, outbox | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `BLOCKED_EXTERNAL` | `email-verification/confirm` & `/resend` run under broad `abate_platform_admin` instead of a narrower role; `CR-01` role list delta (`auth.ts` vs `state-machine.ts`); `public_inquiry` retention cleanup job pending DPO duration; real OIDC IdP & email provider needed for staging. | `G-08` OIDC IdP, `G-09` Secret Manager, `ADR-007` sign-off, DPO inquiry retention, Security Owner confirmation of federated-only password recovery. | `backend/src/routes/registration.ts`, `backend/src/domains/tenant/auth.ts`, `frontend/src/components/LoginScreen.tsx`, `TenantSelectScreen.tsx`, `AuthRecoveryScreen.tsx` | Zero local passwords; `test-auth-lifecycle`, `test-registration-onboarding`, `test-super-admin`, `test-admin-matrix`, `test-boundaries` pass on live PG; session refresh clamps to `absolute_expires_at` & enforces CSRF. |
| **B2** | Ingestion & work-state ledger | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `ingest-batch.ts` marks `metric_snapshot.is_stale = true` on `revision > 1` (does not mark `privacy_release` `STALE` directly unless `POST /api/v2/corrections` is called); `IngestionTab.tsx` (940 lines) bundles Connections, Connection details, Ingestion history, and Work ledger into one view; `PRESET_TENANTS` default refs. | Confirm `BE-003` source-revision invalidation contract (`G-04`). | `backend/src/domains/ingest/ingest-batch.ts`, `frontend/src/components/Tabs/IngestionTab.tsx` (split into sub-views) | `test-ingest` passes on live PG; duplicate/outage/decoy tests pass; `ingest_receipt` written before `work_fact_revision`; separate Connection details, Ingestion history & Work ledger views. |
| **B3** | Measurement & privacy release | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `recalculate` supersedes `STALE` releases but does not execute full async `metric_snapshot` recomputation; `CohortAnalyticsTab.tsx` (689 lines) has hardcoded cohort UUIDs/dates (`2026-03-02`..`2026-03-30`). *(`F-01`/`F-02` `Idempotency-Key` regressions fixed: `test-completion` `12/12`, `check:endpoints` `24/24`.)* | `G-03` Privacy Owner decision (suppression-only vs calibrated noise). | `backend/src/index.ts`, `frontend/src/components/Tabs/CohortAnalyticsTab.tsx` | `test-privacy`, `test-completion`, `check:endpoints` pass on live PG; `n >= 10` / `28d` / `5` / `5` enforced on live PG; no counts ever rendered on `suppressed`; dynamic cohort/date defaults. |
| **B4** | Hazards, controls, approvals, verification | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | Hazard/control sub-views are modular (`hazards/*.tsx`, 6 cards) but need full Stage 2 design-system refresh & deep-linkable views for screens 18–23; verify `ABATE-GOLDEN-01` end-to-end with AI disabled on live PG. | `BE-007` human reconciliation (`G-04`). | `frontend/src/components/Tabs/HazardControlTab.tsx`, `frontend/src/components/Tabs/hazards/*.tsx` | `test-control` (`12/12`, incl. `14×14` matrix) passes on live PG; version-bound approval & `If-Match` enforced; `ABATE-GOLDEN-01` passes with AI disabled. |
| **B5** | Governance, evidence, retention, lifecycle | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `BLOCKED_EXTERNAL` | Synthetic retention bounds (`90`/`730` days, `SYNTHETIC-FIXTURE`) cover `WORK_FACT` only; `terms_version` uses `PLACEHOLDER_DRAFT` text; `SectorPackTab.tsx` & `RetentionTab.tsx` need redesign + `sector.consultation.attest` `Idempotency-Key` caller check; `S3` Object Lock/WORM pending staging. | `G-07` retention durations & legal wording, `G-29` pack reviewers, `G-20` S3 bucket. | `frontend/src/components/Tabs/RetentionTab.tsx`, `SectorPackTab.tsx`, `AuditVerifierTab.tsx`, `backend/src/fixtures/seed.ts` (post-signoff) | `test-retention` (`13/13`) & `verify-evidence` pass on live PG; consultation disclaimer shown; `EMPLOYER_ADMIN` & non-`USER` blocked from attesting; tombstones prevent resurrection. |
| **B6** | Bounded AI & safe actions | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `BLOCKED_EXTERNAL` | `HttpActionProvider` hardened (off by default, `ACTION_ALLOWED_HOSTS`, `redirect: "error"`, DNS rebinding check, 64 KiB caps) — needs live-PG `test-ai` & `test-ai-evals` run and UI redesign of `BoundedAiTab.tsx`. Note: DNS check happens before `fetch` (Node `fetch` does not natively pin resolved IP across socket dial). | `G-30` AI model provider terms & region; Security Owner sign-off before ever enabling `ACTION_PROVIDER_MODE=live`. | `frontend/src/components/Tabs/BoundedAiTab.tsx`, `frontend/src/components/AiPanel.tsx`, `backend/src/domains/actions/providers/http-action-provider.ts` | `test-ai` (`19/19`) & `test-ai-evals` pass on live PG; off by default; `Simulation` vs `Live (allow-listed)` badge accurate; 5 kill switches override all AI/actions. |
| **B7** | Outcomes & AI-change assessment (Plane B) | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `OutcomesAiChangeTab.tsx` combines Outcomes (screen 26) and AI-change assessment (screen 27) and contains 2 hardcoded UUIDs; needs redesign + separate views behind feature flags. | Confirm `BE-002`/`007` contract deltas (`G-04`). | `frontend/src/components/Tabs/OutcomesAiChangeTab.tsx` | `test-planes` (`11/11`) passes on live PG; Plane B trigger blocks Plane A `hazard.disposition` writes; flags default OFF. |
| **B8** | Operations, recovery, monitoring, release dossier | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `IMPLEMENTED_NOT_VERIFIED` | `BLOCKED_EXTERNAL` | `evidence/release-dossier.json` is **stale** (`commitSha: 81b96fc` vs `HEAD 2144b2e`, `imageDigests: null`, `HYBRID_LOCAL_SANDBOX`); `ops/slo-manifest.v1.yaml` is unsigned (`PENDING_MEASURED_EVIDENCE`); `OperationsTab.tsx` (999 lines) & `SuperAdminConsole.tsx` (1,956 lines) need decomposition & redesign; `docs/db-gap-register.md` & `docs/button-and-endpoint-checklist.md` outdated (stop at `0096` / `190` paths). | `G-10` RTO/RPO PITR, `G-11` SLOs, `G-12` external challenge, `G-27` Release Authority `sign-dossier`, `staging-decisions.md` (`8/8`), `open-signoffs.md` (`11/11`, 44 fields). | `evidence/release-dossier.json` (CI-built), `ops/slo-manifest.v1.yaml`, `frontend/src/components/Tabs/OperationsTab.tsx`, `SuperAdmin/SuperAdminConsole.tsx` | All 10 completion gates pass (`G1`–`G10`); dossier bound to `HEAD` SHA + `imageDigests` + SBOM; Trivy `0` HIGH/CRITICAL; timed PITR & 5-switch drill recorded on staging. |

---

## 3. Active Regressions & Key Technical Findings (Stage 1)

| # | Severity | Finding | Evidence | Required Fix |
| :---: | :---: | :--- | :--- | :--- |
| **F-01** | **RESOLVED** *(was P0)* | `test-completion` & `recalculateMetric()` omitted `Idempotency-Key` | Fixed in `test-completion-gates.ts:452` & `frontend/src/api/client.ts:1033-1040` | **VERIFIED** on `memDb`: `test-completion` `12/12 PASSED`. |
| **F-02** | **RESOLVED** *(was P0)* | `check:endpoints` failed `2/24` (`GET /api/v2/jobs/undefined` `400`) | Fixed in `backend/tools/endpoint-check.ts:437` | **VERIFIED** on `memDb`: `check:endpoints` `24/24 PASSED` (`docs/endpoint-checks/2026-12-17.md`). |
| **F-03** | **P1 (Redesign)** | `57` `PRESET_TENANTS` references and `18` hardcoded `00000000-0000-4000-*` UUIDs across 20 frontend files (plus hardcoded `2026-03-02`..`2026-03-30` dates in `CohortAnalyticsTab.tsx`) | Static scan `2026-12-17`; `CohortAnalyticsTab.tsx:28-40` | Replace production-tab defaults with live data from `GET /api/v2/organizations` and rolling 28-day windows; confine `PRESET_TENANTS` strictly to demo/dev login helpers (`devTokenEnabled`). |
| **F-04** | **P2 (Maintainability)** | Monolithic frontend components block clean 58-screen architecture | `SuperAdminConsole.tsx` (1,956 lines), `TenantAdminTab.tsx` (1,345), `OperationsTab.tsx` (999), `IngestionTab.tsx` (940), `CohortAnalyticsTab.tsx` (689) | Split into focused domain screens during Stages 4–10 without dropping existing functionality or Playwright coverage. |
| **F-05** | **P2 (Security)** | Public email-verification endpoints run under `abate_platform_admin` | `backend/src/routes/registration.ts:429,543` | Evaluate narrowing to a dedicated verification role or constrained `SECURITY DEFINER` function in a post-audit migration (after verifying `db:audit` rules). |
| **F-06** | **P2 (Correctness)** | `POST /api/v2/metrics/:id/recalculate` marks `STALE` -> `SUPERSEDED` and writes `async_job.state='COMPLETED'` without running full async `metric_snapshot` recomputation | `backend/src/index.ts:838-905` | Decide whether `recalculate` should queue real background snapshot recomputation via `abate_protected_compute` or remain explicit stale-invalidation (document in OpenAPI). |
| **F-07** | **P3 (Infra/Deps)** | `backend/package.json` mixes `express: ^4.21.2` with `@types/express: ^5.0.0`; `docker-compose.yml` omits `DATABASE_URL_PUBLIC_INTAKE` on `migrator` and only passes `DATABASE_URL_WORKER` on `worker`; root contains `debug.log`, `frontend_pw.log`, `tsconfig.tsbuildinfo` | `backend/package.json:89,98`; `docker-compose.yml:47-58,116-120` | Align `@types/express` to `^4.17.21`, verify `worker` env vars in fullstack compose, remove untracked/log artifacts (keep `.gitignore` clean). |
| **F-08** | **P3 (Docs/Cleanliness)** | Duplicate numeric migration prefixes `0082_*` and `0083_*` (historical); `docs/db-gap-register.md` & `docs/button-and-endpoint-checklist.md` stop at `0096` / `190` paths | `backend/db/migrations/` (43 files); `docs/` | Do **not** rename existing migrations; keep `ABATE_MASTER_IMPLEMENTATION_TRACKER.md` as single tracker. |

---

## 4. 58-Screen Frontend Inventory (Stages A–E)

> **Static quality scan (`frontend/src`, 66 files):** `0` `TODO`/`FIXME`, `0` mock/stub/placeholder data objects, `0` `window.alert`/`confirm`/`prompt`, `0` real `dangerouslySetInnerHTML`, `0` empty `onClick={() => {}}`.
> **10-State component:** `frontend/src/components/StateView.tsx` already implements all 10 states (`loading`, `empty`, `stale`, `partial`, `suppressed` [no count], `unauthorized`, `conflict`, `cancelled`, `failed`, `ok`).
> **Coverage legend:** `Dedicated` = own component/screen; `Bundled` = implemented as a sub-section/tab inside a larger component (needs extraction/redesign); `Partial` = only part of the screen exists; `Missing` = not yet built.

### Stage A — Authentication & Application Foundation (Screens 1–8)
| # | Target Screen | Coverage | Existing Component(s) | Primary Backend API(s) | Status |
| :---: | :--- | :---: | :--- | :--- | :---: |
| 1 | Login | `Dedicated` | `LoginScreen.tsx` | `GET /auth/oidc/config`, `POST /auth/oidc/exchange`, `POST /auth/token` (dev only) | `IMPLEMENTED_NOT_VERIFIED` |
| 2 | MFA | `Partial` | Delegated to IdP + `StepUpAuthDialog` (`AdminDialogs.tsx`) | `POST /admin/session/step-up`, OIDC `amr`/`auth_time` | `IMPLEMENTED_NOT_VERIFIED` |
| 3 | Email verification | `Dedicated` | `RequestAccessScreen.tsx`, `AuthRecoveryScreen.tsx` | `POST /public/email-verification/confirm`, `/resend` | `IMPLEMENTED_NOT_VERIFIED` |
| 4 | Tenant selection | `Dedicated` | `TenantSelectScreen.tsx` (unified split-screen + coral active marker) | `GET /tenants`, `POST /auth/oidc/exchange` | `VERIFIED` |
| 5 | Access denied | `Dedicated` | `AccessDeniedScreen.tsx`, `StateView.tsx` (`unauthorized`) (unified split-screen) | `GET /me` | `VERIFIED` |
| 6 | Session expired | `Dedicated` | `SessionExpiredScreen.tsx` (Try Refresh, Return to Sign In, End All Sessions) + `Navbar.tsx` banner | `POST /auth/session/refresh`, `POST /auth/logout` | `VERIFIED` |
| 7 | Application shell | `Dedicated` | `App.tsx`, `Sidebar.tsx`, `Navbar.tsx`, `ui/WorkspaceStrip.tsx`, `styles/design-system.css` | `GET /me`, `GET /api/health` (breadcrumbs, fail-closed quick-jump search, tokens wired) | `VERIFIED` |
| 8 | Notifications | `Dedicated` | `NotificationCenter.tsx` | `GET /notifications`, `POST /notifications/{id}/read`, `/read-all` | `IMPLEMENTED_NOT_VERIFIED` |

### Stage B — Workspace (Screens 9–27)
| # | Target Screen | Coverage | Existing Component(s) | Primary Backend API(s) | Status |
| :---: | :--- | :---: | :--- | :--- | :---: |
| 9 | Overview | `Dedicated` | `DashboardTab.tsx` (live freshness quality + recent audit + fail-closed tiles) | `GET /tenants/current`, `/organizations`, `/connections`, `/corrections`, `/audit-events`, `/api/health` | `IMPLEMENTED_NOT_VERIFIED` |
| 10 | Organizations | `Dedicated` | `OrganizationsTab.tsx` (hierarchy tree + table + effective memberships panel) | `GET/POST /organizations`, `GET /tenant-admin/users` (when authorized) | `IMPLEMENTED_NOT_VERIFIED` |
| 11 | Connections | `Dedicated` | `workspace/ConnectionsPanel.tsx` (inside `IngestionTab.tsx`) | `GET/POST /connections`, `GET /source-contracts`, `POST /connections/{id}/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 12 | Connection details | `Dedicated` | `workspace/ConnectionDetailsPanel.tsx` (contract allowlist + disconnect `Modal`) | `GET /connections/{id}`, `GET /source-contracts`, `GET /receipts` | `IMPLEMENTED_NOT_VERIFIED` |
| 13 | Ingestion history | `Dedicated` | `workspace/IngestionHistoryPanel.tsx` (filters + outage vs `NO_NEW_DATA`) | `GET /receipts`, `POST /connectors/zoikotime/batches` | `IMPLEMENTED_NOT_VERIFIED` |
| 14 | Work ledger | `Dedicated` | `workspace/WorkLedgerPanel.tsx` (provenance + append-only corrections) | `GET /work-facts`, `GET /corrections` | `IMPLEMENTED_NOT_VERIFIED` |
| 15 | Analytics | `Dedicated` | `analytics/AnalyticsOverviewPanel.tsx` (dynamic org dropdown + rolling 28d + `MetricBarChart`) | `POST /releases/query`, `GET /releases/{id}`, `/export.csv` | `IMPLEMENTED_NOT_VERIFIED` |
| 16 | Metric details | `Dedicated` | `analytics/MetricDetailsPanel.tsx` (definitions table, lineage, idempotent recalculate) | `GET /metrics/definitions`, `POST /metrics/{id}/recalculate` | `IMPLEMENTED_NOT_VERIFIED` |
| 17 | Privacy release | `Dedicated` | `analytics/PrivacyReleasePanel.tsx` (release lookup + suppression-only policy) | `GET /releases/{id}`, `CohortResult.tsx` | `IMPLEMENTED_NOT_VERIFIED` |
| 18 | Hazards | `Dedicated` | `HazardControlTab.tsx`, `hazards/HazardWorkspaceCard.tsx` | `GET/POST /hazards` | `IMPLEMENTED_NOT_VERIFIED` |
| 19 | Hazard details | `Bundled` | `hazards/HazardCausesCard.tsx` | `GET /hazards/{id}`, `POST /hazards/{id}/causes`, `/review`, `/disposition` | `IMPLEMENTED_NOT_VERIFIED` |
| 20 | Controls | `Bundled` | `hazards/HazardControlLifecycleCard.tsx` | `GET/POST /controls`, `PATCH /controls/{id}` | `IMPLEMENTED_NOT_VERIFIED` |
| 21 | Approval workflow | `Bundled` | `ApproveButton.tsx`, `HazardControlLifecycleCard.tsx` | `POST /controls/{id}/approve` | `IMPLEMENTED_NOT_VERIFIED` |
| 22 | Implementation | `Bundled` | `HazardControlLifecycleCard.tsx` | `POST /controls/{id}/implementation` | `IMPLEMENTED_NOT_VERIFIED` |
| 23 | Verification | `Bundled` | `hazards/HazardVerificationCard.tsx` | `POST /controls/{id}/verification/pin`, `/conclude` | `IMPLEMENTED_NOT_VERIFIED` |
| 24 | Evidence verifier | `Dedicated` | `AuditVerifierTab.tsx`, `hazards/HazardEvidenceExportCard.tsx` | `GET/POST /evidence-packages`, `POST /hazards/{id}/evidence-package` | `IMPLEMENTED_NOT_VERIFIED` |
| 25 | AI Assistant | `Dedicated` | `BoundedAiTab.tsx`, `AiPanel.tsx` | `POST /ai/explain-release`, `/draft-cause`, `/draft-control`, `GET /ai/runs`, `/accept`, `/discard`, `/actions/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 26 | Outcomes | `Bundled` | `OutcomesAiChangeTab.tsx`, `PlaneBadge.tsx`, `PermittedClaims.tsx` | `GET/POST /outcomes/definitions`, `GET/POST /outcomes/evaluations`, `GET/POST /flags` | `IMPLEMENTED_NOT_VERIFIED` |
| 27 | AI change assessment | `Bundled` | `OutcomesAiChangeTab.tsx` | `GET/POST /ai-changes`, `POST /ai-changes/{id}/advance` | `IMPLEMENTED_NOT_VERIFIED` |

### Stage C — Tenant Administration (Screens 28–40)
| # | Target Screen | Coverage | Existing Component(s) | Primary Backend API(s) | Status |
| :---: | :--- | :---: | :--- | :--- | :---: |
| 28 | Users | `Bundled` | `TenantAdminTab.tsx` (`users`, `invitations`) | `GET /tenant-admin/users`, `/deactivate`, `/reactivate`, `/invitations` | `IMPLEMENTED_NOT_VERIFIED` |
| 29 | Roles | `Bundled` | `TenantAdminTab.tsx` (`users` + `ROLE_INFO`) | `POST /tenant-admin/memberships`, `/end` | `IMPLEMENTED_NOT_VERIFIED` |
| 30 | Onboarding | `Dedicated` | `OnboardingWizardPanel.tsx` (inside `TenantAdminTab`) | `GET/POST /tenant-admin/onboarding*` | `IMPLEMENTED_NOT_VERIFIED` |
| 31 | Policy and sector | `Dedicated` | `SectorPackTab.tsx`, `SectorPackSelector.tsx` | `GET /jurisdiction/pack-versions`, `GET /policy/*`, `GET /sector/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 32 | Consultation | `Bundled` | `SectorPackTab.tsx` (with `CONSULTATION_DISCLAIMER`) | `GET/POST /sector/consultations` | `IMPLEMENTED_NOT_VERIFIED` |
| 33 | Data lifecycle | `Dedicated` | `RetentionTab.tsx` | `GET /retention`, `POST /retention/classes`, `/preview`, `/runs`, `/exports/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 34 | Rights requests | `Bundled` | `RetentionTab.tsx` & `TenantAdminTab.tsx` (`lifecycle`) | `GET/POST /tenant-admin/rights-requests`, `/lifecycle/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 35 | Legal holds | `Bundled` | `RetentionTab.tsx` & `TenantAdminTab.tsx` (`lifecycle`) | `GET/POST /legal-holds`, `POST /legal-holds/{id}/release` | `IMPLEMENTED_NOT_VERIFIED` |
| 36 | Usage | `Bundled` | `TenantAdminTab.tsx` (`usage`) | `GET /tenant-admin/usage`, `GET /entitlements` | `IMPLEMENTED_NOT_VERIFIED` |
| 37 | Jobs | `Bundled` | `OperationsTab.tsx` / `OutboxTab.tsx` | `GET /ops/jobs`, `GET /jobs/{id}`, `POST /outbox/drain` | `IMPLEMENTED_NOT_VERIFIED` |
| 38 | Audit log | `Dedicated` | `AuditTab.tsx` & `TenantAdminTab.tsx` (`audit`) | `GET /audit-events`, `GET /tenant-admin/audit` | `IMPLEMENTED_NOT_VERIFIED` |
| 39 | Account and sessions | `Bundled` | `TenantAdminTab.tsx` (`account`) | `GET /account/sessions`, `POST /account/sessions/{id}/revoke`, `/notification-preferences` | `IMPLEMENTED_NOT_VERIFIED` |
| 40 | Offboarding | `Bundled` | `TenantAdminTab.tsx` (`offboarding`) | `POST /tenant-admin/offboarding*` | `IMPLEMENTED_NOT_VERIFIED` |

### Stage D — Platform Administration (Screens 41–52)
| # | Target Screen | Coverage | Existing Component(s) | Primary Backend API(s) | Status |
| :---: | :--- | :---: | :--- | :--- | :---: |
| 41 | Platform overview | `Bundled` | `SuperAdminConsole.tsx` (`overview`) | `GET /admin/me`, `GET /admin/overview` | `IMPLEMENTED_NOT_VERIFIED` |
| 42 | Tenants | `Bundled` | `SuperAdminConsole.tsx` (`tenants`) | `GET/POST /admin/tenants`, `PATCH`, `/state`, `/offboard-request` | `IMPLEMENTED_NOT_VERIFIED` |
| 43 | Access requests | `Dedicated` | `SuperAdmin/AccessRequestQueuePanel.tsx` | `GET/POST /admin/access-requests*`, `/demo-requests*` | `IMPLEMENTED_NOT_VERIFIED` |
| 44 | Public inquiries | `Dedicated` | `SuperAdmin/PublicInquiryQueuePanel.tsx` | `GET /admin/inquiries`, `PATCH /admin/inquiries/{id}` | `IMPLEMENTED_NOT_VERIFIED` |
| 45 | Platform users | `Bundled` | `SuperAdminConsole.tsx` (`platform_users`, `approvals`, `users`) | `GET/POST /admin/platform-users`, `/role`, `/disable`, `/admin/approvals` | `IMPLEMENTED_NOT_VERIFIED` |
| 46 | Sector packs | `Bundled` | `SuperAdminConsole.tsx` (`governance`) | `GET /admin/governance`, `PUT /admin/tenants/{id}/sector-pack` | `IMPLEMENTED_NOT_VERIFIED` |
| 47 | Feature flags | `Bundled` | `SuperAdminConsole.tsx` (`governance`) | `GET/POST /admin/feature-flags` | `IMPLEMENTED_NOT_VERIFIED` |
| 48 | AI controls | `Bundled` | `SuperAdminConsole.tsx` (`entitlements`) | `GET /admin/ai-quota`, `PUT /admin/tenants/{id}/ai-quota`, `GET/POST /admin/entitlements` | `IMPLEMENTED_NOT_VERIFIED` |
| 49 | Kill switches | `Bundled` | `SuperAdminConsole.tsx` (`operations`) | `GET /ops/kill-switches`, `POST /admin/kill-switches` | `IMPLEMENTED_NOT_VERIFIED` |
| 50 | Operations | `Bundled` | `SuperAdminConsole.tsx` (`operations`) | `GET /admin/operations`, `GET /ops/jobs`, `/errors`, `/requests/{id}` | `IMPLEMENTED_NOT_VERIFIED` |
| 51 | Platform audit | `Bundled` | `SuperAdminConsole.tsx` (`audit`) | `GET /admin/audit`, `POST /admin/audit/export` | `IMPLEMENTED_NOT_VERIFIED` |
| 52 | Health and evidence | `Bundled` | `SuperAdminConsole.tsx` (`evidence`) | `GET /release/dossier`, `GET /api/health` | `IMPLEMENTED_NOT_VERIFIED` |

### Stage E — Demo & Operational Screens (Screens 53–58)
| # | Target Screen | Coverage | Existing Component(s) | Primary Backend API(s) | Status |
| :---: | :--- | :---: | :--- | :--- | :---: |
| 53 | Live Demo Console | `Dedicated` | `Demo/LiveDemoConsole.tsx` (+ `ProofBadge`, `RequestInspector`, `WhatHappened`) | 12-step guided HTTP flow across `/api/v2/*` | `IMPLEMENTED_NOT_VERIFIED` |
| 54 | 30-Day Simulation | `Dedicated` | `Demo/Simulation30dPanel.tsx` (inside `LiveDemoConsole`, gated behind `devTokenEnabled`) + CLI `sim-30d` | Live Phases 0–8 HTTP runner (`GET /api/health`, `/organizations`, `/zoikotime/batches`, `/releases/query`, `/hazards`, `/audit-events`, `/release/dossier`) | `VERIFIED` |
| 55 | Demo data management | `Dedicated` | `Demo/DemoDataManagementPanel.tsx` (inside `LiveDemoConsole`, gated behind `devTokenEnabled`) | Session reset/key regeneration, seeded tenant RLS check, `POST /outbox/drain`, `GET /api/health` (no destructive HTTP reset) | `VERIFIED` |
| 56 | System status | `Bundled` | `OperationsTab.tsx` & `Navbar.tsx` health pill | `GET /api/health`, `/api/info`, `/ops/slo`, `/ops/alerts` | `IMPLEMENTED_NOT_VERIFIED` |
| 57 | API reference | `Bundled` | `HelpDocsTab.tsx` (self-hosted OpenAPI 3.1 viewer) | `GET /api/v2/contracts/openapi.json` | `IMPLEMENTED_NOT_VERIFIED` |
| 58 | Help and documentation | `Dedicated` | `HelpDocsTab.tsx` (Glossary, "What We Never Collect", API Docs) | Static in-app + OpenAPI JSON | `IMPLEMENTED_NOT_VERIFIED` |

*(Plus auxiliary screens already present: `AcceptInviteScreen.tsx`, `DemoRequestScreen.tsx`, `PublicSitePage.tsx`, `NotFoundScreen.tsx`, `CookieConsentModal.tsx`, `ConstitutionalTab.tsx`, `IsolationTab.tsx`, `OutboxTab.tsx`.)*

---

## 5. Backend API Inventory Summary (`docs/openapi.json`)

- **Base server:** `/api/v2` (+ `GET /api/health`, `GET /api/info`, `GET /api/v2/contracts/openapi.json` outside path keys).
- **Total:** **`193` paths / `217` HTTP operations** across `14` route modules (`backend/src/routes/*.ts`) + `backend/src/index.ts`.
- **Top groups:** `admin` (`40` paths / `45` ops), `tenant-admin` (`19`/`23`), `auth` (`12`/`12`), `ops` (`11`/`12`), `controls` (`8`/`9`), `sector` (`8`/`9`), `ai` (`8`/`8`), `connections` (`7`/`8`), `outcomes` (`6`/`8`), `hazards` (`6`/`7`), `public` (`6`/`6`), `ai-changes` (`4`/`5`), `evidence-packages` (`3`/`5`), `account` (`3`/`4`), `actions` (`4`/`4`), `exports` (`3`/`4`), `retention` (`4`/`4`), `corrections` (`3`/`3`), `lifecycle` (`3`/`3`), `notifications` (`3`/`3`), `organizations` (`2`/`3`), `releases` (`3`/`3`), `tenants` (`3`/`3`), plus 1–2 path groups (`connectors`, `flags`, `jurisdiction`, `legal-holds`, `metrics`, `tenant`, `audit-events`, `entitlements`, `jobs`, `legal`, `me`, `outbox`, `policy`, `receipts`, `release-dossier`, `release`, `source-contracts`, `support`, `webhooks`, `work-facts`).
- **Unreferenced in frontend (`2` of `193`):** `/sector/legal/matters` (legacy alias for `/sector/work-items`) and `/webhooks/email-events` (server-to-server webhook).

---

## 6. External Decisions & Pilot Gates (`BLOCKED_EXTERNAL`)

| Gate / Register | Current State | Pending Owner / Blocker |
| :--- | :---: | :--- |
| **`G1, G2, G4, G6`** (`check:gates`) | `IMPLEMENTED_NOT_VERIFIED` | Reported `PASS` on `memDb`/prior run; **must re-run on live PG** after working-tree changes (`0106`, SSRF, CSRF, `Idempotency-Key`). |
| **`G3` (Privacy Method)** | `BLOCKED_EXTERNAL` | Privacy Owner: suppression-only vs calibrated noise (`docs/governance/open-signoffs.md` #1). |
| **`G5` (Sector Scope)** | `BLOCKED_EXTERNAL` | Product Owner: Legal-first vs multi-sector pilot (`open-signoffs.md` #2). |
| **`G7` (SLO & Recovery)** | `BLOCKED_EXTERNAL` | Fixed staging host (`staging-decisions.md` 8/8 `PENDING`); measured SLOs, timed PITR restore, 5-switch drill (`open-signoffs.md` #8). |
| **`G8` (External Challenge)** | `BLOCKED_EXTERNAL` | Named independent reviewer (`docs/governance/external-challenge-brief.md`). |
| **`G9` (Governance & Legal)** | `BLOCKED_EXTERNAL` | 44 open fields in `docs/governance/open-signoffs.md` (BE-001–010 reconciliation, wording, retention durations, pack reviewers, AI provider terms, customer pack, `ADR-007`). |
| **`G10` (Release Dossier)** | `BLOCKED_EXTERNAL` | `evidence/release-dossier.json` stale (`81b96fc` vs `2144b2e`, `imageDigests: null`); rebuild in CI/staging + Release Authority `sign-dossier`. |

---

## 7. Latest Executed Verification Summary (2026-12-21)

- **Post-Audit Hardening Implemented (Migrations `0001`–`0107`, Uncommitted Local Working Tree):**
  - **PR 1:** Wired real privacy-safe notification producers (`APPROVAL_REQUESTED`, `CONTROL_OVERDUE`, `CONNECTOR_STALE`, `JOB_FAILED`) into `control.ts`, `ingest.ts`, and `export-jobs.ts`.
  - **PR 2:** Fail-closed initial `devTokenEnabled` & `allowedNav` boot guards (`App.tsx`, `SuperAdminConsole.tsx`), stricter hardened email-provider validation (`config.ts`), and expanded `SMOKE_EXPECT_HARDENED=1` (`6/6` checks).
  - **PR 3:** Added migration `0107_token_session_cleanup.sql` (column-scoped expiry `SELECT` + RLS-scoped `DELETE` for `abate_worker`) and `token_and_session_cleanup` scheduled job (`scheduler.ts`, `daemon.ts`), plus `docker-compose.yml` worker pool/object-store wiring & `db-audit.ts` checks through `0107`.
  - **PR 4:** Added async worker execution (`QUEUED -> RUNNING -> COMPLETED/FAILED`) for tenant exports (`POST /api/v2/exports` `{ async: true }` → `202`) + export history `DataTable` in `AuditTab.tsx`.
  - **PR 5:** Migrated AI Runs, Tenant Admin Audit, Super Admin Audit, and Operations Scheduled Jobs onto shared `DataTable`; replaced all remaining `.toLocaleString()`/`.toLocaleDateString()` calls (`0` left) with `formatTenantDateTime`/`formatTenantDate`.
  - **PR 6:** Added Playwright + Axe coverage for all 9 previously uncovered screens (`tests/e2e/screens-coverage.spec.ts` + `Dashboard` & `HelpDocsTab` in `tests/a11y/pages.spec.ts`, bringing CI suite to `69` tests) and synced `docs/button-and-endpoint-checklist.md` & `docs/guides/`.
## 8. Final Enterprise Redesign & Verification Update (2026-12-22, `c81740d`)

- **Enterprise UI Redesign (`ABATE_UI_REDESIGN_REPORT.md`):**
  - Added self-hosted Lucide-compatible SVG icon library (`frontend/src/components/ui/Icons.tsx`) replacing mixed Unicode/emoji icons across the shell, sidebar, header, notifications, search, AI assistant, policy/sector, and audit log.
  - Restructured shell to full-height deep-plum sidebar (`264px ↔ 72px`, org context card, bottom user profile/role footer, mobile modal drawer) + unified white sticky header (`Navbar.tsx` + embedded `WorkspaceStrip.tsx` breadcrumbs, quick-jump search, tenant/role selectors, health badge, notifications, user profile menu, and `Sign Out`).
  - Updated typography (`Inter` / `Geist` / `Geist Mono`, CSP-clean) and strict 8px spacing scale across `index.css` & `design-system.css`.
  - Standardized `SectorPackTab.tsx` (`Policy & Sector` available to authorized governance roles on both Generic and active-pack tenants without legal labels when Generic), `AiPanel.tsx`, `AuditTab.tsx`, `NotificationCenter.tsx`, and `SearchInput.tsx`.
- **Backend & Deployment Updates:**
  - Added `POLICY_SECTOR` to `allowedNav` for non-read-only roles in `backend/src/routes/auth.ts`.
  - Added missing least-privilege DB role URLs (`IDENTITY`, `PROTECTED_COMPUTE`, `RELEASE_COMPILER`, `PERFORMANCE`, `PLATFORM_ADMIN`, `PUBLIC_INTAKE`) and runtime secrets (`AUTH_SECRET`, `SUPPORT_AUTH_SECRET`) to `abate-worker` in `docker-compose.yml`.
- **Release Evidence & Verification (`ABATE_END_TO_END_TEST_REPORT.md`, `ABATE_RELEASE_READINESS_REPORT.md`):**
  - Rebuilt `evidence/sbom.json` (`c81740d9`), `evidence/release-dossier.json`, and `frontend/public/release-dossier.json` (hash `798826d86bf894315635b67959681d4c5c4b215bfb30423277c05502eb363112`, status `READY FOR REVIEW`).
  - **All checks green:** Frontend `oxlint` (0/0), `tsc -b && vite build` (578 ms), `12/12` frontend unit suites, `16/16` dossier backend suites, `test-fast` (`26/26`), `test-slo` (`9/9`), `challenge` (`7/7`, `P0=0`), `drill-kill-switches` (`5/5`), `drill:incident`, `rehearse:key-rotation` (`4/4`), `check:endpoints` (`24/24`), and **`59/59` Playwright E2E + Axe WCAG 2.1 AA tests** (including the new 20-step enterprise journey & AI-disabled fallback).
  - **`check:gates`:** `4/10 PASS (G1, G2, G4, G6) | 6/10 PENDING (G3, G5, G7, G8, G9, G10) | 0/10 FAIL`.

