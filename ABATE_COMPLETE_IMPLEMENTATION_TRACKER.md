# ABATE — Complete Implementation Tracker

**Last Updated:** 2026-12-10
**Complete E2E Guide:** [ABATE_COMPLETE_END_TO_END_WORKFLOW_AND_DEMO_GUIDE.md](./ABATE_COMPLETE_END_TO_END_WORKFLOW_AND_DEMO_GUIDE.md)
**Source Roadmap:** `Abate_Playbook_Analysis_and_Backend_Roadmap.pdf`, `Abate_Completion_Plan_DB_Backend_Frontend.pdf`, `docs/gap-register.md`, `docs/architecture/ADR-007-admin-model-stepup-foureyes.md`, `Zoiko_Abate_URL_Path_Architecture_v1.0.docx`
**Honesty Rule:** Items are marked `COMPLETED` only when implemented in code **and** verified by executed tests/builds. External human sign-offs (`docs/governance/open-signoffs.md`) and fixed-host staging runs (`check:gates` `4/10 PASS | 6/10 PENDING | 0/10 FAIL`) remain `BLOCKED` on their named owners/infrastructure.

---

## 1. Execution Waves Overview

| Wave | Scope | Status | Notes |
|---|---|---|---|
| **Wave 0** | Audit, baseline, CI (`test-super-admin` & `test-admin-matrix` wired into both live-PG and offline jobs), merge hygiene | **COMPLETED (Green `main` CI)** | Both GitHub Actions jobs (`verify` & `e2e-a11y`) passed green on `main` (`5b7dea5` / `2e9e928`); `evidence/db-audit-report.json` & `evidence/explain-plans-report.json` added to CI artifacts |
| **Wave 1** | Authentication, tenancy, DB integrity, RLS, `abate_platform_admin` (`0092`–`0094`), auth sessions/invites (`0095`), insert-only `abate_public_intake` & onboarding/terms tables (`0096`) | **COMPLETED (Code & Migrations `0001`–`0096`)** | Verified `db:audit`, `verify-pg`, `test-pg-parity`, `test-auth-lifecycle`, `test-registration-onboarding`, `test-super-admin`, `test-admin-matrix`, `docs/db-gap-register.md` |
| **Wave 2** | Backend domains, OpenAPI (`190` paths / `165` client calls), hardened Super Admin (`/api/v2/admin/*`), Tenant Admin (`/api/v2/tenant-admin/*`), Registration/Onboarding/Legal/Offboarding routes | **COMPLETED (Code & OpenAPI `0` Drift)** | Real OIDC `amr`/`auth_time` step-up, four-eyes (`202`/`403`/`409`) + min-2 deadlock guard (`409`), `SameSite=Strict` admin cookies + CSRF (`403`), approval-based intake (`self_serve_signup` OFF), ingestion readiness guard, short-retention prune, `generate:openapi -- --check` `0` drift |
| **Wave 3** | Ingestion, deterministic measurement & Privacy Release | **COMPLETED (Code)** | `test-ingest` (`9/9`) & `test-privacy` (`9/9`, incl. night-shift & DST edge-case lab) pass; privacy method human sign-off (`G-03`) pending |
| **Wave 4** | Hazard -> Cause -> Control -> Approval -> Implementation -> Verification | **COMPLETED (Code)** | `test-control` passes on live PG CI; `EMPLOYER_ADMIN` refused `403` on approval & disposition; control owner cannot approve own control outside local/test; `BE-007` human reconciliation (`G-04`) pending |
| **Wave 5** | Governance, evidence manifests, lifecycle, retention & tombstones | **COMPLETED (Code)** | `test-retention` (`13/13`) & `test-planes` (`9/9`, incl. 4-family Phase 3 disclosure tests) pass; real retention durations (`G-07`) pending |
| **Wave 6** | Login screen, hardened Super Admin Console, Tenant Admin Console & complete Customer Frontend | **COMPLETED (Green `main` CI)** | `SuperAdminConsole.tsx`, `TenantAdminTab.tsx`, `AdminDialogs.tsx`; `oxlint` `0 warnings and 0 errors`; `frontend test` & `build` green |
| **Wave 7** | Sector-neutral architecture & preview-pack lockdown | **COMPLETED (Code)** | `lint:sector-neutrality` (`0` violations), `sector-pack.test.tsx` (preview disabled); product ADR (`G-06`) pending |
| **Wave 8** | Bounded AI, action execution boundaries & Plane B outcomes | **COMPLETED (Code)** | `test-ai` & `test-ai-evals` pass; `/api/v2/ops/ai-quota` content-free (`withOps` only); model provider terms (`G-30`) pending |
| **Wave 9** | Operations, monitoring, recovery, staging tooling & security hardening | **COMPLETED (Code; Staging & Docs `DRAFT`)** | Live-PG `reconcileLiveRestoredPostgres` (`G-20`/`G-22`), S3 SSE + `getBucketVersioning()`, `preflight:staging`, `evidence/explain-plans-report.json`, `ops/secrets-inventory.md`, `docs/governance/external-challenge-brief.md`, `docs/governance/signoff-request-pack.md`, `ADR-007` (`DRAFT`); Security Owner / DPO sign-offs & fixed staging run (`G-10`/`G-11`) pending |
| **Wave 10** | Public URL architecture (`ZAB-WEB-URL-001` 81 static + 14 dynamic + 404 exclusions), Playwright E2E (16 specs) + Axe WCAG 2.1 AA, and complete documentation | **COMPLETED (Code & Unit Tests)** | Verified `oxlint` (`0` warnings/errors), `frontend test` (`4/4` suites), `frontend build` (Vite + TS `7.0.2`), `tsc -p tsconfig.app.json --noEmit`; see [ABATE_COMPLETE_END_TO_END_WORKFLOW_AND_DEMO_GUIDE.md](./ABATE_COMPLETE_END_TO_END_WORKFLOW_AND_DEMO_GUIDE.md) |

---

## 2. Detailed Feature & Component Tracker

### A. Database & Migrations (`backend/db/`)
| Item | Status | Location | Tests / Validation | Remaining Issues |
|---|---|---|---|---|
| Core schema & RLS (`0001`–`0088`) | COMPLETED | `backend/db/migrations/0001..0088` | `migrate`, `db:audit` | None |
| Outbox pruning, migrator policy, views, Super Admin & governance (`0089`–`0094`) | COMPLETED | `backend/db/migrations/0089..0094` | `test-worker`, `db:audit`, `test-pg-parity` | `ADR-006` & `ADR-007` Security Owner sign-off |
| Server-side `auth_session`, `admin_session`, `tenant_invitation` & `demo_request` (`0095`) | COMPLETED | `backend/db/migrations/0095_auth_sessions_invites_demo_intake.sql` | `test-auth-lifecycle`, `e2e/auth-lifecycle.spec.ts` | None |
| Approval-based `access_request`, `email_verification_token`, `terms_version`/`acceptance`, `tenant_onboarding`, `tenant_offboarding_request`, `abate_public_intake`, `outcome_definition.id` (`0096`) | COMPLETED | `backend/db/migrations/0096_registration_onboarding_and_intake_role.sql` | `test-registration-onboarding`, `e2e/registration-onboarding.spec.ts`, `db:audit` | Owner decisions in `docs/governance/registration-onboarding-decisions.md` |

### B. Authentication & Authorization (`backend/src/routes/auth.ts`, `domains/tenant/auth.ts`, `domains/support/support-auth.ts`)
| Item | Status | Location | Tests / Validation | Remaining Issues |
|---|---|---|---|---|
| Tenant JWT & OIDC PKCE + HttpOnly cookie | COMPLETED | `backend/src/routes/auth.ts`, `platform/oidc.ts` | `test-fast`, `test-boundaries`, `e2e/pilot-oidc.spec.ts` | None |
| Support zero-impersonation token | COMPLETED | `backend/src/domains/support/support-auth.ts` | `test-fast`, `test-admin-matrix`, `test-pg-parity` | None |
| Hardened Super Admin auth (`SameSite=Strict` cookie + CSRF + short TTL + IP allowlist + real OIDC `amr`/`auth_time` step-up + four-eyes + min-2 deadlock guard) | COMPLETED (Local Live PG 16.2) | `backend/src/domains/support/support-auth.ts`, `routes/admin.ts` | Live PG 16.2 `test-super-admin` (`13/13`), `test-admin-matrix` (`5/5`, `258` assertions) | `ADR-007` Security Owner & `ADMIN_IP_ALLOWLIST` staging/pilot decision pending |
| Tenant Admin separation (`EMPLOYER_ADMIN` excluded from `APPROVAL_ROLES`, suspended tenant & deactivated principal refusal) | COMPLETED | `backend/src/domains/tenant/auth.ts`, `routes/control.ts`, `routes/tenant-admin.ts` | `test-admin-matrix`, `e2e/tenant-admin.spec.ts` | None |
| Frontend Login / Logout / Role-based routing | COMPLETED | `frontend/src/App.tsx`, `components/LoginScreen.tsx` | `e2e/login-and-super-admin.spec.ts`, `frontend build` | None |

### C. Super Admin Platform (`backend/src/routes/admin.ts`, `frontend/src/components/SuperAdmin/`)
| Item | Status | Location | Tests / Validation | Remaining Issues |
|---|---|---|---|---|
| Platform Overview & `/api/v2/admin/me` Server-Driven Nav | COMPLETED | `routes/admin.ts`, `SuperAdminConsole.tsx` | `test-super-admin`, `e2e/login-and-super-admin.spec.ts` | None |
| Tenant Management (Create, Edit `If-Match`, Four-Eyes Suspend, Activate, Four-Eyes Offboard, Launched/Baseline Sector Pack) | COMPLETED | `routes/admin.ts`, `SuperAdminConsole.tsx` | `test-super-admin`, `test-admin-matrix`, `e2e/login-and-super-admin.spec.ts` | None |
| Platform Users & Four-Eyes Approval Queue | COMPLETED | `routes/admin.ts`, `SuperAdminConsole.tsx`, `AdminDialogs.tsx` | `test-super-admin`, `test-admin-matrix`, `e2e/login-and-super-admin.spec.ts` | None |
| Tenant User & Access Management (Pseudonymous/Masked + Audited View + `EMPLOYER_ADMIN`-Only Bootstrap) | COMPLETED | `routes/admin.ts`, `SuperAdminConsole.tsx` | `test-super-admin`, `test-admin-matrix`, `e2e/login-and-super-admin.spec.ts` | DPO sign-off (`ADR-007`) pending |
| Governance, Preview-Pack Lockdown, Feature Flags, Entitlements & AI Quotas | COMPLETED | `routes/admin.ts`, `SuperAdminConsole.tsx`, `SectorPackSelector.tsx` | `test-super-admin`, `sector-pack.test.tsx`, `e2e/login-and-super-admin.spec.ts` | None |
| Platform Operations, Governed Kill Switches, Immutable Audit & Audited Export | COMPLETED | `routes/admin.ts`, `routes/ops.ts`, `SuperAdminConsole.tsx` | `test-super-admin`, `test-worker`, `e2e/login-and-super-admin.spec.ts` | None |
| Evidence & Release Dossier Visibility (Strictly Read-Only, Zero Ratify Action) | COMPLETED | `routes/ops.ts`, `SuperAdminConsole.tsx`, `OperationsTab.tsx` | `e2e/login-and-super-admin.spec.ts`, `build-dossier.ts` | Release Authority human sign-off (`sign-dossier`) |

### D. Tenant / Customer Frontend (`frontend/src/components/Tabs/`)
| Screen / Tab | Status | Location | Tests / Validation | Remaining Issues |
|---|---|---|---|---|
| Login & Tenant Selection | COMPLETED | `App.tsx`, `LoginScreen.tsx` | `e2e/login-and-super-admin.spec.ts`, `e2e/pilot-oidc.spec.ts` | None |
| Tenant Admin Console (Users, Effective-Dated Roles, OIDC Invites, Orgs, Connections, Sector Settings, Lifecycle, Own Audit, Usage) | COMPLETED | `TenantAdminTab.tsx`, `routes/tenant-admin.ts` | `test-admin-matrix`, `e2e/tenant-admin.spec.ts`, `a11y/pages.spec.ts` | None |
| Public Site, Demo Intake, Accept Invite, Tenant Select, Access Denied & 404 (`ZAB-WEB-URL-001`) | COMPLETED | `PublicSitePage.tsx`, `DemoRequestScreen.tsx`, `AcceptInviteScreen.tsx`, `TenantSelectScreen.tsx`, `AccessDeniedScreen.tsx`, `NotFoundScreen.tsx`, `urlArchitecture.ts` | `url-architecture.test.tsx`, `e2e/url-architecture.spec.ts`, `e2e/auth-lifecycle.spec.ts` | None |
| Dashboard | COMPLETED | `DashboardTab.tsx` | `components.test.tsx`, `a11y/pages.spec.ts` | None |
| Organizations | COMPLETED | `OrganizationsTab.tsx` | `e2e/live-demo-console.spec.ts`, `e2e/all-tabs-buttons.spec.ts` | None |
| Connections / Ingestion | COMPLETED | `IngestionTab.tsx` | `e2e/ingestion-and-minimization.spec.ts`, `e2e/all-tabs-buttons.spec.ts` | None |
| Analytics / Privacy Release | COMPLETED | `CohortAnalyticsTab.tsx` | `e2e/privacy-and-hazards.spec.ts`, `e2e/all-tabs-buttons.spec.ts` | None |
| Hazards & Controls (BE-007 incl. `/start` & `/reopen`) | COMPLETED | `HazardControlTab.tsx`, `hazards/*`, `ApproveButton.tsx` | `components.test.tsx`, `e2e/all-tabs-buttons.spec.ts`, `test-control` | None |
| Evidence & Audit Verifier | COMPLETED | `AuditTab.tsx`, `AuditVerifierTab.tsx` | `e2e/audit-verifier.spec.ts`, `e2e/all-tabs-buttons.spec.ts` | None |
| Retention, Holds, Rights | COMPLETED | `RetentionTab.tsx` | `e2e/retention-and-ops.spec.ts`, `e2e/responsive-and-sector-neutral.spec.ts` | Real statutory durations (`G-07`) |
| Policy & Sector Packs | COMPLETED | `SectorPackTab.tsx` | `sector-pack.test.tsx`, `e2e/responsive-and-sector-neutral.spec.ts` | Sector scope ADR (`G-06`) |
| Bounded AI Panel | COMPLETED | `BoundedAiTab.tsx`, `AiPanel.tsx` | `test-ai`, `e2e/all-tabs-buttons.spec.ts` | Production LLM provider terms (`G-30`) |
| Outcomes (Plane B) & AI Change | COMPLETED | `OutcomesAiChangeTab.tsx` | `test-planes`, `e2e/all-tabs-buttons.spec.ts` | None |
| Operations Console | COMPLETED | `OperationsTab.tsx` | `components.test.tsx`, `e2e/retention-and-ops.spec.ts` | Fixed staging run (`G7`) |
| Live Demo Console | COMPLETED | `LiveDemoConsole.tsx` | `e2e/live-demo-console.spec.ts` | None |

### E. Blockers Requiring Human / External Infrastructure
| Blocker | Gate / Gap | Owner | Status |
|---|---|---|---|
| Privacy method decision (deterministic suppression vs calibrated noise) | G3 / G-03 | Privacy Owner | BLOCKED (Human Decision) |
| `BE-001`–`010` spec reconciliation | G9 / G-04 | Architecture Owner | BLOCKED (Human Review) |
| Legal wording & real retention durations | G9 / G-07 | Legal / Data Owners | BLOCKED (Human Sign-Off) |
| Sector scope ADR ("all professionals") | G5 / G-06 | Product Owner | BLOCKED (Human Decision) |
| Jurisdiction pack content reviews | G9 / G-29 | Sector Legal Counsel | BLOCKED (Human Review) |
| Model provider terms & region | G9 / G-30 | Legal & Product | BLOCKED (Human Sign-Off) |
| Fixed staging host, OIDC, KMS, S3, measured SLO/RTO/RPO | G6, G7 / G-08..11, G-20, G-22, G-25 | Infra / Ops | BLOCKED (Staging Host) |
| Independent challenge by non-builder | G8 / G-12, G-31 | External Reviewer | BLOCKED (External Reviewer) |
| Release dossier human sign-off (`sign-dossier`) | G10 / G-27 | Release Authority | BLOCKED (Human Sign-Off) |
