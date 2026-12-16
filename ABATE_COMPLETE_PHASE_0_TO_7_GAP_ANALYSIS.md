# ABATE Complete Phase 0–7 Gap Analysis & PDF Reconciliation

**Authoritative Specifications Analyzed (All 10 PDFs):**
1. `Abate_Phase0_Foundation.pdf` (10 pages, Package B0)
2. `Abate_Phase1_Tenancy_Identity_Outbox.pdf` (9 pages, Package B1, Domain S01)
3. `Abate_Phase2_Ingestion_Work_Ledger.pdf` (8 pages, Package B2, Domains S02/S03)
4. `Abate_Phase3_Measurement_and_Privacy_Release.pdf` (9 pages, Package B3, Domains S04/S06)
5. `Abate_Phase4_Risk_Workflow_First_Slice.pdf` (9 pages, Package B4, Domains S05/S07)
6. `Abate_Phase5_Governance_Evidence_Lifecycle.pdf` (9 pages, Package B5, Domains S10/S11/S12)
7. `Abate_Phase6_Bounded_AI_and_Actions.pdf` (9 pages, Package B6, Domains S08/S09)
8. `Abate_Phase7_Outcomes_and_AI_Change.pdf` (9 pages, Package B7, Plane B & AI Work-Design Risk)
9. `Abate_Playbook_Analysis_and_Backend_Roadmap.pdf` (13 pages, ZAB-ENG-001 v1.0 analysis)
10. `Abate_Playbook_Analysis_and_Backend_Roadmap (1).pdf` (13 pages — verified identical to #9 across all 13 pages, Oct 23, 2026)

---

## 1. Playbook vs. Phase 0–7 Reconciliation & Stack Architecture

- **Playbook Baseline (`ZAB-ENG-001 v1.0`)**: Describes a modular Django monolith + PostgreSQL + object storage + Redis + Temporal across B0–B8.
- **Phase 0–7 Guides**: Translate every invariant, DB role, RLS rule, command pipeline, privacy compiler, workflow state machine, governance pack, bounded AI gateway, and two-plane boundary into TypeScript + PostgreSQL + Node Worker (recorded in `adr/ADR-000-typescript-stack.md`).
- **Existing Abate Repository**: Implements this TypeScript architecture as an Express 4 + PostgreSQL 16 (`pg` with 11 least-privilege DB roles & `FORCE ROW LEVEL SECURITY`) + standalone Node Worker daemon (`backend/src/worker/daemon.ts`) + React 19 / Vite 8 SPA (`frontend/`) with 39 ordered SQL migrations (`0001`–`0102`), 220+ `/api/v2/*` routes, canonical OpenAPI 3.1 contract (`docs/openapi.json` -> `frontend/src/api/openapi.generated.ts`), and 56 backend verification tools + 18 Playwright E2E & Axe WCAG 2.1 AA specs.
- **Constitutional Guardrails Enforced Across Codebase**:
  - Zero individual psychosocial, performance, mental-health, or employability scoring.
  - Zero screenshots, keystrokes, URLs, app names, communication content, medical reasons, or sentiment mining (`Zod .strict()` rejection prior to persistence/logging).
  - Physical separation of Plane A (Risk Assurance) and Plane B (Work-Design Outcomes) via DB roles (`abate_performance`), GUC `app.write_plane`, and PostgreSQL triggers (`assert_plane_a()`).
  - `STALE` / `INSUFFICIENT_DATA` / `NOT_APPLICABLE` never interpreted as zero work or reduced risk.
  - Privacy Release (`n >= 10`, 28-day Class B/C window, symmetric difference `>= 5`, residual `>= 5`, tenant-wide `pg_advisory_xact_lock`, no `contributor_count` column on `released_artifact`).
  - Zero-impersonation Platform Super Admin perimeter (`abate_platform_admin` role, separate audience/secret, step-up MFA, 4-eyes approval, immutable `platform_audit_event`).

---

## 2. Phase 0–7 Requirement-to-Implementation Matrix

| Phase | Domains / Scope | Backend Status | Frontend Status | Database Status | Identified Gaps to Remediate |
|---|---|---|---|---|---|
| **Phase 0** | Foundation, CI, DB roles, ADRs, OpenAPI, Fixtures | **Implemented** (`bootstrap`, `migrate`, `seed-demo`, `test-fast`, `lint:boundaries`, `generate:openapi`, ADRs 000–007, CI) | **Implemented** (Brand tokens, 10-state `StateView`, typed `api()` client) | **Implemented** (`0001_roles.sql`, `db/init/01-roles.sql`, 11 non-owner `NOBYPASSRLS` roles) | Update OpenAPI contract & generated types for new endpoints; fix Playwright `login-and-super-admin.spec.ts` hardcoded port `5173`. |
| **Phase 1** | Tenancy, Identity, Auth, Sessions, Audit, Idempotency, Outbox | **Mostly Implemented** (OIDC PKCE/JWKS, HttpOnly `abate_session` + CSRF, `auth_session`, `withTenant`, `runCommand`, `outbox_event` + worker daemon + DLQ) | **Partial / Bugs** (`LoginScreen` plain single-column inside app header with dev context bar; no standalone `/auth/verify` or `/forgot-password` recovery UI; OIDC multi-tenant switcher bug in `Navbar`; Super Admin OIDC JWT not validated before console mount; no silent cookie refresh / 401 expiry redirect; no tab-level `allowedNav` guard) | **Implemented** (`0010`, `0011`, `0080`, `0084`, `0093`, `0094`, `0095`, `0096`, `0098`) | 1. Add `POST /api/v2/auth/session/refresh` for durable cookie session renewal.<br>2. Add `POST /api/v2/public/email-verification/resend` (non-enumerating 202).<br>3. Upgrade `LoginScreen` to enterprise split-screen design with dedicated clean auth header, show/hide credential toggle, session-expired banner, and links to recovery/verify/register.<br>4. Build `AuthRecoveryScreen` for `/forgot-password`, `/reset-password`, `/auth/verify`, `/auth/confirm`.<br>5. Fix `RequestAccessScreen` inline field validation + Resend Verification Code button.<br>6. Fix OIDC multi-tenant dropdown (`Navbar` -> `handleChooseAuthTenant`).<br>7. Validate Super Admin OIDC JWT before mounting `SuperAdminConsole`.<br>8. Pass deep-link sub-sections (`/app/onboarding`, `/app/account`) into `TenantAdminTab` and fix timezone default.<br>9. Enforce `allowedNav` guard before rendering workspace tabs. |
| **Phase 2** | Ingestion without Overcollection & Work-State Ledger | **Implemented** (ZoikoTime + CalendarCadence `.strict()` contracts, webhook HMAC/replay, HKDF pseudonyms, separate `identity_map`, atomic receipt + watermark + outbox, freshness/coverage `STALE`) | **Implemented** (`IngestionTab`, connection pause/resume/suspend/disconnect, receipts, decoy lab, stale copy) | **Implemented** (`0020`, `0081`) | None critical; verify full ingestion & minimization suites pass. |
| **Phase 3** | Deterministic Measurement & Privacy Release | **Mostly Implemented** (`metric_definition` immutability trigger, interval union/DST calculator, `compileRelease` with tenant advisory lock, `disclosure_ledger`, `released_artifact` without count column, CSV export) | **Implemented** (`CohortAnalyticsTab`, `CohortResult`, reconstruction lab, CSV export) | **Implemented** (`0030`, `0082`, `0083`, `0090`) | Upgrade `POST /api/v2/metrics/:id/recalculate` to run via `runCommand` (atomic audit + `metric.recalculation.requested` outbox event + durable `async_job` tracking) instead of raw inline write without outbox/audit. |
| **Phase 4** | Risk, Control, Approval & Verification Workflow | **Implemented** (State machine `DRAFT->CLOSED->REOPENED`, `material_hash` + `If-Match` version-bound approvals, separation of duties, pinned verification plans, risk transfer flags, evidence export) | **Implemented** (`HazardControlTab` + 6 modular sub-cards, approval conflict handling, refusal lab) | **Implemented** (`0040`, `0063`) | Verify full Phase 4 control & refusal suites pass. |
| **Phase 5** | Governance, Jurisdiction Packs, Evidence & Lifecycle | **Implemented** (Effective-dated `policy_pack`, `decision_envelope`, Merkle `evidence_package` + independent CLI `verify-evidence.ts`, retention runs, legal holds, GDPR erasure tombstones, async tenant exports) | **Implemented** (`RetentionTab`, `AuditVerifierTab`, `CorrectionBanner`, `TenantAdminTab` lifecycle) | **Implemented** (`0050`, `0051`, `0061`, `0064`, `0101`) | Public site forms (`/contact`, `/trust/data-rights/request`, `/security/review-request`, `/support/request`, `/participate`) in `PublicSitePage.tsx` are client-only stubs — add migration `0103_public_inquiries.sql`, `POST /api/v2/public/inquiries` (`abate_public_intake`), `GET /api/v2/admin/inquiries`, and wire `PublicSitePage.tsx`. |
| **Phase 6** | Bounded AI & Safe Action Execution | **Mostly Implemented** (8-stage AI pipeline, 6 output validators, monthly budget quota, kill switches, `HttpModelProvider` + mock, signed action grants, fencing tokens, `UNKNOWN_OUTCOME` reconciliation) | **Mostly Implemented** (`BoundedAiTab`, `AiPanel` with citations/uncertainty/fallback, attack lab) | **Implemented** (`0060`) | 1. Add durable delivery-receipt lookup (`lookupReceipt`) to `ticket_notification` and `calendar_window` action providers so `POST /api/v2/actions/:id/reconcile` works end-to-end.<br>2. Guard `BoundedAiTab` kill-switch toggle when `!devTokenEnabled` so it does not call dev-only `/api/v2/ops/auth/token`. |
| **Phase 7** | Work-Design Outcomes (Plane B) & AI-Change Assessment | **Implemented** (Feature flags, immutable `outcome_class`, 4 outcome families, `abate_performance` DB role, Plane-A DB triggers, 8-stage `ai_workdesign_assessment`, permitted claims) | **Implemented** (`OutcomesAiChangeTab`, `PlaneBadge`, `PermittedClaims`, separate Plane A / B UI sections) | **Implemented** (`0070`, `0084`, `0087`) | Verify full Phase 7 plane-separation & AI-change suites pass. |
| **Admin / Ops (B8)** | Super Admin Console, Tenant Admin, Onboarding, Notifications, SLO | **Implemented** (38 Super Admin routes, 16 Tenant Admin routes, 16 Ops routes, 12 Registration/Onboarding routes, Notifications, Email webhooks) | **Implemented** (`SuperAdminConsole`, `TenantAdminTab`, `OnboardingWizardPanel`, `OperationsTab`, `NotificationCenter`) | **Implemented** (`0092`–`0102`) | Add Public Inquiries visibility to Super Admin Console or verify API wiring; fix `TenantAdminTab` timezone default & deep-link section initialization. |

---

## 3. Summary of Specific Defects & Gaps Scheduled for Immediate Fix

1. **Backend — Missing Resend Email Verification API**: Add `POST /api/v2/public/email-verification/resend` (rate-limited, timing-padded, uniform non-enumerating 202, rotates single-use token).
2. **Backend — Missing Cookie Session Refresh API**: Add `POST /api/v2/auth/session/refresh` (CSRF-verified, validates active `auth_session` idle/absolute timeouts and active membership, rotates `abate_session` cookie).
3. **Backend — Missing Public Inquiry Persistence (PublicSitePage Stub)**: Add migration `0103_public_inquiries.sql`, mem-db support, `POST /api/v2/public/inquiries` (insert-only `abate_public_intake`, strict Zod, `noEmployeeDataConfirmed: true`, honeypot, rate limit), and `GET /api/v2/admin/inquiries`.
4. **Backend — Metric Recalculation Inline Write**: Upgrade `POST /api/v2/metrics/:id/recalculate` to emit a transactional `audit_event` + `outbox_event` (`metric.recalculation.requested`) alongside durable `async_job` persistence.
5. **Backend — Action Provider Reconciliation**: Implement idempotent `lookupReceipt()` on default `ticket_notification` and `calendar_window` providers in `backend/src/domains/actions/dispatch.ts`.
6. **Frontend — Enterprise Login & Auth UX Overhaul**: Redesign `LoginScreen.tsx` into a polished enterprise split-panel auth layout with clean auth header (no dev workspace context bar when signed out), show/hide secret toggle, session-expiry notice, and direct navigation to recovery/verify/register/invite/demo.
7. **Frontend — Dedicated Recovery & Email Verification Screens**: Create `AuthRecoveryScreen.tsx` handling `/forgot-password`, `/reset-password`, `/auth/verify`, and `/auth/confirm` with live verification + resend API integration.
8. **Frontend — `RequestAccessScreen.tsx` Validation & Resend**: Add per-field client validation for all required text fields and a live "Resend Verification Code" control.
9. **Frontend — Critical Integration Bugs**:
   - Fix OIDC multi-tenant dropdown in `Navbar`/`App.tsx` to invoke `handleChooseAuthTenant`.
   - Validate Super Admin OIDC JWT via `exchangeAdminOidcJwt` / `fetchAdminMe` before entering `SuperAdminConsole`.
   - Wire `PublicSitePage.tsx` forms to `POST /api/v2/public/inquiries`.
   - Wire deep-link URL routes (`/app/onboarding`, `/app/account`, etc.) to `TenantAdminTab`'s active section and initialize `selectedTimezone` from `tenantInfo.display_timezone`.
   - Enforce `allowedNav` guard in `App.tsx` tab rendering.
   - Add proactive cookie session refresh & 401 session-expired handling in `App.tsx`.
   - Guard dev-only `requestSupportToken` in `BoundedAiTab.tsx` when `!devTokenEnabled`.
10. **Tests & Contracts**:
    - Regenerate `docs/openapi.json` and `frontend/src/api/openapi.generated.ts` via `generate:openapi`.
    - Fix `tests/e2e/login-and-super-admin.spec.ts` hardcoded port `5173` so it uses Playwright's configured `baseURL`.
    - Add tests for resend verification, cookie session refresh, public inquiries, and recovery/verify screens; execute all backend, frontend, build, lint, and Playwright E2E/A11y suites.
