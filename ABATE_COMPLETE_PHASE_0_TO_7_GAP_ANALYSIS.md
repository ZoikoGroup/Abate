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

---

## 4. Re-Verification Against HEAD (`2144b2e`, 2026-12-17)

> **Environment note:** Local PostgreSQL was unreachable during this run (`[DB] PostgreSQL is unreachable: using the in-memory store`). All backend integration suites below executed against `memDb`. **Live-PostgreSQL** RLS, role grants, `db:audit`, and `test-pg-parity` must be re-run against a live Postgres 16 instance (or CI). Note also that the Phase 0–7 PDFs are derived implementation guides; the controlling `ZAB-BE-001` to `010` specifications remain unverified by engineering and require a named human owner.

### Executed Verification Summary

| Suite / Command | Result | Notes |
|---|---|---|
| `backend`: `npm run build` (`tsc`) | **PASS** (exit 0) | Clean TypeScript compile |
| `backend`: `npm run test-fast` | **PASS** (23/23) | Unit & policy invariants |
| `backend`: `npm run lint:wording` | **PASS** (0 violations / 210 files) | |
| `backend`: `npm run lint:boundaries` | **PASS** (0 violations / 190 files) | |
| `backend`: `npm run lint:sector-neutrality` | **PASS** (14 allowed files / 189) | |
| `backend`: `npm run test-boundaries` | **PASS** (58/58) | `memDb` |
| `backend`: `npm run test-ingest` (Phase 2) | **PASS** (9/9) | `memDb` |
| `backend`: `npm run test-privacy` (Phase 3) | **PASS** (10/10) | `memDb` |
| `backend`: `npm run test-control` (Phase 4) | **PASS** (12/12) | `memDb` |
| `backend`: `npm run test-retention` (Phase 5) | **PASS** (13/13) | `memDb` |
| `backend`: `npm run test-ai` (Phase 6) | **PASS** (19/19) | `memDb` |
| `backend`: `npm run test-planes` (Phase 7) | **PASS** (11/11) | `memDb` |
| `backend`: `npm run test-auth-lifecycle` | **PASS** (8/8) | Includes new session-refresh security tests (`memDb`) |
| `backend`: `npm run test-registration-onboarding` | **PASS** (15/15) | `memDb`; Test 12 ran with `pgLive=false` |
| `backend`: `npm run test-slo` | **PASS** (8/8) | `memDb` (in-memory only — not measured staging SLOs) |
| `backend`: `npm run verify-evidence` | **PASS** | SHA-256 + Merkle self-test |
| `backend`: `npm run check:gates` | **4 PASS / 6 PENDING / 0 FAIL** | See Phase 8 & G6/G10 caveats below |
| `frontend`: `npm run test` | **PASS** (5/5 suites) | Components, sector pack, auth-lifecycle, URL arch, sidebar |
| `frontend`: `npm run build` (`tsc -b && vite build`) | **PASS** (518ms) | |

*(Playwright E2E + Axe and live-Postgres `db:audit` / `test-pg-parity` were not executed in this sandboxed run because PostgreSQL is unreachable.)*

### Row-by-Row Re-Verification (Phases 0–7)

- **Phase 0**: Builds, lints, lockfiles, ADRs, and OpenAPI contract pass. **Open**: Confirm `tests/e2e/login-and-super-admin.spec.ts` on live stack; update migration count above (now 42+ files through `0105_tenant_outcomes_disposition_erasure.sql`, not `0102`).
- **Phase 1**: `POST /api/v2/auth/session/refresh`, `POST /api/v2/public/email-verification/resend`, `AuthRecoveryScreen.tsx` (federated OIDC recovery; zero local passwords), and `test-auth-lifecycle` (8/8) are implemented. **Open**:
  - `POST /api/v2/auth/session/refresh` (`backend/src/routes/auth.ts:554`) sets rotated cookie JWT `ttlSec = 3600` without clamping to remaining `absolute_expires_at` (though `validateAndTouchAuthSession` enforces `absolute_expires_at` on the DB row).
  - `assertLogoutCsrf` (`backend/src/routes/auth.ts:150-156`) enforces `X-Csrf-Token` only when `abate_csrf` cookie is present.
  - `POST /api/v2/public/email-verification/confirm` (`registration.ts:429`) and `/resend` (`registration.ts:543`) run under `withPlatformAdmin` (`abate_platform_admin`) rather than a narrowly scoped role.
  - Public IP rate limiters in `registration.ts:392, 511, 607` read `X-Forwarded-For` directly without trusting-proxy enforcement, and `rate-limit.ts:165-168` stores **plaintext** IPs and `actorSubject` in `rate_limit_bucket.bucket_key`.
  - No cleanup job exists for expired `rate_limit_bucket` or `public_inquiry` rows.
  - `POST /api/v2/public/inquiries` uses `15/15min` IP limit (in-memory, vs `10/15min` for `access-requests`) and has no per-email limit; `GET /api/v2/admin/inquiries` omits `notes` and is not yet rendered in `SuperAdminConsole`.
- **Phase 2**: 9/9 `test-ingest` + minimization pass on `memDb`. `ingest_receipt` is inserted before `work_fact_revision` (`ingest-batch.ts:127`). **Open**: Re-verify on live Postgres.
- **Phase 3**: 10/10 `test-privacy` pass on `memDb`. `POST /api/v2/metrics/:id/recalculate` (`index.ts:838-905`) runs inside `runCommand` and leaves `RELEASED` artifacts untouched (only transitions `STALE` -> `SUPERSEDED`). **Open**:
  - `recalculate` writes `async_job` with `state='COMPLETED'` immediately while returning HTTP 202 `status: "QUEUED"`, does not trigger actual `metric_snapshot` recomputation, and silently generates an `Idempotency-Key` if omitted.
  - `ingest-batch.ts:284-297` marks `metric_snapshot.is_stale = true` on `revision > 1`, whereas `privacy_release` is only marked `STALE` when `POST /api/v2/corrections` (`recordCorrection`) is called.
- **Phase 4**: 12/12 `test-control` pass on `memDb`.
- **Phase 5**: 13/13 `test-retention` pass on `memDb`. `public_inquiry` migration `0103` and routes exist. **Open**:
  - `sector_consultation_attestation` (`sector-work.ts:205`) reuses `org.create` (`RISK_OWNER`, `CONTROL_OWNER`, `REVIEWER`, `EMPLOYER_ADMIN` — including `EMPLOYER_ADMIN`!), does not check `principal.kind === 'USER'`, silently generates an `Idempotency-Key`, and `SectorPackTab.tsx:570-630` does **not** display a "not legal advice" disclaimer.
  - `public_inquiry.retain_until` (90 days) is a placeholder awaiting DPO approval; no pruning job deletes expired rows.
- **Phase 6**: 19/19 `test-ai` pass on `memDb`. `HttpActionProvider` is off by default (`ACTION_PROVIDER_MODE=live`). **Open**:
  - `http-action-provider.ts` / `ssrf.ts` **lack**: (a) a destination hostname allow-list (block-list only), (b) `redirect: "error"` / `"manual"` (Node `fetch` follows redirects by default), (c) DNS resolution & IP pinning against DNS rebinding, and (d) request/response body size limits (`await res.json()` unbounded).
  - `BoundedAiTab.tsx` has no "Simulation" vs "Live" badge/label for action execution.
- **Phase 7**: 11/11 `test-planes` pass on `memDb`. **Open**: Record BE-002/003/005/006/007/010 contract deltas before real customer use.

---

## 5. Phase 8 Audit (B8 — Hardening, Recovery & Release Decision)

| Area | Status | Evidence & Finding |
|---|---|---|
| **Kill switches** | **Partial (Code Ready, Un-drilled on Staging)** | Independent switches exist (`use_case:`, `model:`, `provider:`, `tool:`, `connector:`, `all_ai`, release path, pack). `test-slo` & `test-ai` pass on `memDb`. Five-switch live drill on fixed staging is still pending. |
| **Release Evidence Dossier** | **STALE / Incomplete** | `evidence/release-dossier.json` is bound to commit `81b96fc` (stale vs HEAD `2144b2e`), generated `2026-12-10`, `postgresRequirementEnv: "HYBRID_LOCAL_SANDBOX"`, and `imageDigests: null`. *(Note: `check:gates` G10 message inaccurately describes it as bound to commit SHA + image digests.)* |
| **SLO Manifest** | **Unsigned / Unmeasured** | `ops/slo-manifest.v1.yaml` defines targets (`reads <=500ms`, `writes <=800ms`, `releases <=1500ms`, `99.9%`, `RPO <=15m`, `RTO <=4h`), but `signed_by` is `PENDING_NAMED_REVIEWER` (`verified: false`) and `signature_status: "PENDING_MEASURED_EVIDENCE"`. `test-slo` numbers are `memDb`-only. |
| **Runbooks & Alerts** | **Present (Not Exercised on Staging)** | `ops/runbooks.md`, `docs/runbooks/*`, `ops/alerts.prometheus.yml`, `ops/alertmanager.yml`, `ops/dashboards/abate-pilot-overview.json` exist. `test-fast` verifies alert rules. Live incident exercise & timed PITR restore on staging remain pending. |
| **Completion Gates (G1–G10)** | **4 PASS / 6 PENDING** | `G1, G2, G4, G6` report PASS (though **G6 should be treated as PARTIAL** until `HttpActionProvider` redirects/DNS-rebinding/size-limits/allow-list and `rate_limit_bucket` hashing are fixed, and **G10** requires rebuilding dossier with HEAD SHA + `imageDigests`). `G3, G5, G7, G8, G9, G10` are `PENDING`. |

---

## 6. Open Rows Sorted by Action Pile

### Pile A — Engineering Can Close Now (Small PRs, Tests First)
1. **[DONE in working tree] Hash `rate_limit_bucket` keys** (`backend/src/platform/rate-limit.ts`, migration `0106_rate_limit_cleanup_and_hardening.sql`, `backend/src/worker/scheduler.ts`): HMAC-SHA256 `req.ip` and `actorSubject`; added `rate_limit_prune` scheduled job and `abate_worker` `SELECT, DELETE` grant.
2. **[DONE in working tree] Harden `HttpActionProvider` & `ssrf.ts`**: added `ACTION_ALLOWED_HOSTS` allow-list (fail-closed in hardened envs), `redirect: "error"`, `assertSafeOutboundDns` (DNS rebinding guard), 64 KiB request/response size caps, and live `Simulation` vs `Live (allow-listed)` badge in `BoundedAiTab.tsx`.
3. **[DONE in working tree] Restrict & label `sector_consultation_attestation`**: added dedicated `sector.consultation.attest` permission (excludes `EMPLOYER_ADMIN`), enforced `principal.kind === 'USER'`, required `Idempotency-Key` header (400 if missing), and added `CONSULTATION_DISCLAIMER` (*"does not constitute legal advice or regulatory certification"*) via `frontend/src/utils/vocabulary.ts` -> `SectorPackTab.tsx`.
4. **[DONE in working tree] Harden public route rate limits & `auth/session/refresh` edges**:
   - Replaced raw `X-Forwarded-For` with `req.ip` (trust-proxy aware) and hashed IP keys in `registration.ts` and `auth.ts` (`demo-requests` also gained `website` honeypot + `10/15min` IP / `3/15min` email limits).
   - Aligned `POST /api/v2/public/inquiries` with `access-requests` (`10/15min` IP + `3/15min` hashed email) and wired `PublicInquiryQueuePanel.tsx` into `SuperAdminConsole` (plain React text escaping, `"public_inquiries"` added to `/api/v2/admin/me`).
   - Clamped `POST /api/v2/auth/session/refresh` cookie JWT `ttlSec` to remaining `absolute_expires_at`, required `abate_csrf` + `X-Csrf-Token`, and wired `sessionExpiresAt` countdown to `Navbar.tsx`.
5. **[DONE in working tree] Fix `recalculate` consistency & `check:gates` honesty**: required `Idempotency-Key` on `POST /api/v2/metrics/:id/recalculate`, aligned response `status: "COMPLETED"` with `async_job.state`, and updated `check-completion-gates.ts` G10 to report `PENDING_STAGING` when `commitSha !== HEAD` or `imageDigests === null`. *(Note: full async snapshot recomputation during `recalculate` remains a follow-up if needed beyond superseding `STALE` releases.)*
6. **[DONE in working tree] Added `public_inquiry` & `rate_limit_bucket` to `docs/governance/external-challenge-brief.md`** *(expired-inquiry pruning waits on DPO retention duration in Pile B).*
7. **Run live-PostgreSQL suites** (`migrate`, `db:audit`, `test-pg-parity`, `test-boundaries`, `test-registration-onboarding`) and Playwright + Axe E2E against live Postgres / CI, then link the green CI run in the status doc.
8. **[DONE in working tree] Sidebar & shell upgrade**: aubergine/ivory/coral active-marker-only, fail-closed `allowedNav`, 264 px ↔ 72 px collapsible icon rail with tooltips & `sr-only` labels, skip link, `prefers-reduced-motion`, `DEMO`/`STAGING` ribbon, session-expiry countdown, dynamic Vite-injected commit SHA footer, and extended `tests/e2e/sidebar-navigation.spec.ts` + `frontend/tests/sidebar.test.tsx`.

### Pile B — Needs a Named Human
1. **Password recovery & HTTP actions sign-off** (Security owner / Product): formally confirm OIDC-delegated recovery (no local passwords) and keep `ACTION_PROVIDER_MODE` off for demos/pilot until approved.
2. **DPO retention duration** for `public_inquiry` (currently 90-day placeholder) and all retention classes (G9).
3. **BE-001 to 010 reconciliation & Phase 7 contract deltas** (Architecture owner, G-04 / G9).
4. **Privacy method decision** (deterministic suppression vs calibrated noise; Privacy owner, G-03 / G3).
5. **Sector scope decision** (Legal first vs multi-sector; Product owner, G-06 / G5).
6. **Legal wording, jurisdiction pack reviewers, model provider terms, support coverage, customer-side packs** (44 open fields in `docs/governance/open-signoffs.md`, G9).
7. **SLO manifest sign-off** (`ops/slo-manifest.v1.yaml` SRE Owner & Release Owner).
8. **Independent external challenge** (outside reviewer -> `evidence/external-challenge-report.json`, G8).
9. **Final release decision** (`sign-dossier.ts` by named Release Authority, G10).

### Pile C — Needs Staging Environment
1. **Measured SLO load test** at manifest workload (`ops/slo-manifest.v1.yaml`) replacing `memDb` / CI-indicative numbers (G7 / G-11).
2. **Timed PITR backup & restore rehearsal** with WAL archiving, tombstone reconciliation, and recorded RTO/RPO (G7 / G-10 / G-22).
3. **Five independent kill-switch live drill** and incident exercise (G7).
4. **Docker image builds with pinned digests**, rebuilt `evidence/release-dossier.json` bound to HEAD SHA + `imageDigests` (G10 / G-27 / G-28).
5. **KMS / Secret Manager** integration & key-rotation rehearsal, real OIDC IdP with MFA, durable S3 object storage, and IT-approved email provider (G6 / G7 / G-08 / G-09 / G-20).

---

## 7. Final 2026-12-22 Status Delta (`c81740d`)

- Enterprise shell, sidebar, header, Lucide icon set, `Policy & Sector` neutral view, `AiPanel`, `AuditTab`, and `NotificationCenter` redesign completed and verified (`59/59` Playwright + Axe WCAG 2.1 AA).
- `abate-worker` least-privilege DB URLs & secrets added to `docker-compose.yml`.
- `evidence/release-dossier.json` rebuilt on `c81740d` (hash `798826d8...`, `READY FOR REVIEW`, `16/16` suites PASS) and `evidence/sbom.json` regenerated (`c81740d9`).
- See `ABATE_COMPLETE_IMPLEMENTATION_AUDIT.md`, `ABATE_UI_REDESIGN_REPORT.md`, `ABATE_END_TO_END_TEST_REPORT.md`, and `ABATE_RELEASE_READINESS_REPORT.md` for full evidence.

