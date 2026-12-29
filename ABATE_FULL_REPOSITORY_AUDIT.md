# Zoiko Abate — Full Repository Audit

**Date:** 2026-12-29  
**Branch:** `Aditya` (HEAD commit `4850ac0`, PR #70 merged locally at `9f4bc58`)  
**Policy:** Uncommitted working-tree edits preserved for end-of-day commit. No release sign-offs or `sign-dossier` executed.

---

## 1. Architecture Summary

| Layer | Stack | Location |
|---|---|---|
| Frontend | React + TypeScript + Vite (CSP-clean, zero external CDN imports) | `frontend/src/` |
| Backend | Express + TypeScript (`tsc` → `dist/`) | `backend/src/` |
| Database | PostgreSQL 16 with Forced RLS & 11 least-privilege roles | `backend/db/migrations/` (0001–0110) |
| Workers | Dedicated background daemon (outbox, inbox, retention, scheduled jobs) | `backend/src/worker/` |
| Contract | Single-source OpenAPI spec (`docs/openapi.json`) + generated client types | `backend/src/contracts/openapi.ts` |
| CI/CD | Live PostgreSQL parity, E2E + Axe WCAG 2.1 AA, Gitleaks, Trivy, SBOM | `.github/workflows/ci.yml` |

---

## 2. Backend Inventory (14 Route Modules)

`admin.ts`, `ai-actions.ts`, `auth.ts`, `control.ts`, `helpers.ts`, `ingest.ts`, `lifecycle.ts`, `notifications.ts`, `ops.ts`, `planes.ts`, `registration.ts`, `sector-work.ts`, `tenant-admin.ts`, `webhooks-email.ts` (plus core routes in `backend/src/index.ts`).

### Domain Modules (`backend/src/domains/`)
- `actions/` — Dispatch, signed grants, SSRF-hardened `HttpActionProvider`
- `ai/` & `aichange/` — Bounded AI gateway, retrieval, validation, kill switches, 7-stage AI work-design change assessment
- `control/` — Hazards, causes, controls, verification plans, evidence export
- `ingest/` — Connections, freshness, strict batch validation, webhook auth
- `lifecycle/` — Retention, legal holds, erasure, corrections, sector packs (`accounting`, `finance`, `generic`, `healthcare`, `legal`, `software-it`), export jobs
- `measure/` — Deterministic calculations & intervals
- `notifications/` — Safe notification producers (no PII / below-floor counts)
- `performance/` — Plane B feature flags, outcome definitions & evaluations
- `privacy/` — Privacy Release compiler & governed metric definitions
- `support/` — Diagnostics & isolated support auth
- `tenant/` — RBAC registry (`auth.ts`) & commands
- `work/` — Versioned HKDF/HMAC tenant-scoped pseudonyms & record keys

---

## 3. Database & Migration Inventory

- **Latest applied migration file:** `backend/db/migrations/0110_email_webhook_replay.sql`
- **Draft migration placement:** `docs/architecture/draft-0111_export_worker_role.sql` (safely outside `backend/db/migrations/`)
- **Hardening applied today:** `backend/tools/migrate.ts` now filters strictly with `/^\d{4}_.+\.sql$/` so misplaced `draft-*.sql` files can never be applied or checksum-locked.
- **Forced RLS & least-privilege roles:** Verified in CI against PostgreSQL 16 (`abate_migrator`, `abate_app`, `abate_worker`, `abate_identity`, `abate_privacy`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin`, `abate_public_intake`).

---

## 4. Security & Logic Fixes Applied Today (Uncommitted)

| File | Fix |
|---|---|
| `.gitleaks.toml`, `.github/workflows/ci.yml` | Committed in `4850ac0`: singular `[allowlist]` + explicit `--config=.gitleaks.toml` for Gitleaks `v8.21.2` |
| `backend/tools/migrate.ts` | Strict `/^\d{4}_.+\.sql$/` filename filter |
| `backend/src/domains/ingest/connections.ts` | `startConnectionBackfill` refuses `PAUSED` and `SUSPENDED` connections (`403 FORBIDDEN`) |
| `backend/src/platform/command.ts`, `connections.ts` | Added `sanitizeForIdempotency` so `rotateConnectionCredentials` returns `newCredential` once and stores `[REDACTED_ONE_TIME_SECRET]` in `idempotency_record.response_body` |
| `backend/src/routes/tenant-admin.ts` | `GET /api/v2/tenant-admin/rights-requests` no longer runs `SELECT *`; omits `subject_pseudonym` |
| `backend/src/domains/tenant/auth.ts`, `backend/src/index.ts` | Added `metric.approve` (`APPROVAL_ROLES`: `RISK_OWNER`, `APPROVER`) and enforced it on `POST /api/v2/metrics/definitions/:id/approve` |
| `backend/tools/test-fast.ts` | Added assertions for credential replay redaction, `PAUSED` backfill refusal, and `isFeatureFlagEnabled` override / missing / failure behavior |
| `frontend/src/styles/design-system.css` | Wave 1 redesign: deep navy `#111C30` sidebar (`260px`), `#F6F8FB` workspace canvas, `#2563EB` primary accent, `#E2E8F0` borders, crisp `64px` sticky header, Inter system typography |

---

## 5. Frontend Inventory & Redesign Status

- **Shell & Reusable UI:** `Sidebar.tsx`, `Navbar.tsx`, `ui/` primitives (`Badge`, `Breadcrumbs`, `Button`, `Card`, `Disclosure`, `FormField`, `Icons`, `KpiStrip`, `MetricChart`, `Modal`, `PageHeader`, `SearchInput`, `WorkspaceStrip`)
- **Public & Auth Screens:** `PublicSitePage`, `LoginScreen`, `TenantSelectScreen`, `AuthRecoveryScreen`, `AcceptInviteScreen`, `RequestAccessScreen`, `DemoRequestScreen`, `AccessDeniedScreen`, `SessionExpiredScreen`, `NotFoundScreen`
- **Authenticated Modules (permission-driven via `GET /api/v2/me` `allowedNav`):** Overview, Organizations, Connections, Analytics, Hazards & Controls, Evidence Verifier, AI Assistant, Outcomes & AI Change, Users & Roles, Data Lifecycle, Policy & Sector, Audit Log, Operations & Support, Help & API Docs, Live Demo Console, Super Admin Console (isolated shell).
- **Navigation rule:** Preserves exact `allowedNav` gating and existing test labels (`Overview`, `Users & Roles`, etc.) while applying the new `#111C30` / `#F6F8FB` / `#2563EB` design system across all modules.

---

## 6. Release Gate & Open Gaps

- **Reported gates (from Dec 28 report; pending fresh CI on remote):** 4 PASS (`G1`, `G2`, `G4`, `G6`), 6 PENDING (`G3`, `G5`, `G7`, `G8`, `G9`, `G10`).
- **Monday List Verified Status:**
  - Trend view with series-break markers (Phase 3): **DONE** (`CohortAnalyticsTab.tsx:404-454`)
  - Control review dates (Phase 4): **DONE** (`contracts/control.ts`, `routes/control.ts`, reminder tested in `test-fast.ts`)
  - Evidence supersession flow end-to-end (Phase 5): **PARTIAL** (contracts + `CorrectionBanner.tsx` present; full E2E verification pending)
  - Tombstone log outside restored data + restore test (Phase 5): **DONE** (`reconcile-after-restore.ts`, `measure-pg-restore.ts`)
  - AI evaluation gate in CI (Phase 6): **DONE** (`.github/workflows/ci.yml` runs `test-ai-evals`)
  - Outcome definition approval flow (Phase 7): **DONE** (`POST /api/v2/outcomes/definitions/:id/approve`)
  - Comparison-basis & confounder fields (Phase 7): **DONE** (`contracts/outcomes.ts`, `openapi.ts`)
  - Email delivery status UI: **DONE** (`TenantAdminTab.tsx:896-911` displays `deliveryStatus` and `bounceReason`)
  - Notification preferences: **DONE** (`NotificationCenter.tsx` + `/account/notification-preferences`)
- **Wave 2 Design-System Migration Status:** **COMPLETED (2026-12-29)**
  - Migrated all remaining `.card` / `.data-table` usages and legacy `#2B1B38` / `#F5F2F8` / `#F8F6FA` inline styles across `ConstitutionalTab.tsx`, `HazardControlTab.tsx`, `AdminDialogs.tsx`, `RetentionTab.tsx`, `TenantAdminTab.tsx`, `OperationsTab.tsx`, `SuperAdminConsole.tsx`, `AccessRequestQueuePanel.tsx`, `PublicInquiryQueuePanel.tsx`, `DemoDataManagementPanel.tsx`, `Simulation30dPanel.tsx`, and `OnboardingWizardPanel.tsx` to `.ds-card`, `.ds-table`, `.ds-table-wrap`, and `var(--ds-*)` tokens (`0` legacy `.card` / `.data-table` classes remaining in `frontend/src/components/**/*.tsx`).
- **Remaining engineering & external items:**
  1. Push `Aditya` after end-of-day commit and confirm both GitHub Actions CI jobs pass on live PostgreSQL and Playwright E2E/Axe.
  2. Complete external human sign-offs (Security ADR-008/ADR-009, IT staging IdP/SMTP/S3, Privacy G3, Product G5, Legal/DPO, external challenge G8, Release Authority G10).

---

## 7. Verification Executed Today

- `npm --prefix backend run build` & `typecheck:tools` — **PASS**
- `npm --prefix backend run generate:openapi -- --check` (199 paths / 195 client call sites / 0 drift), `lint:wording`, `lint:boundaries`, `lint:sector-neutrality` — **PASS**
- `npm --prefix frontend run build:app`, `lint` (`oxlint`, 0 warnings/errors across 120 files), `test` (12/12 suites) — **PASS**
- `npm --prefix tests run typecheck` — **PASS**
- `ABATE_REQUIRE_PG=0` backend suites (`test-fast` 33/33, `test-boundaries`, `test-ingest` 9/9, `test-privacy` 11/11, `test-control` 12/12, `test-retention` 14/14, `test-ai` 20/20, `test-ai-evals` 100%, `test-planes` 11/11, `test-worker` 9/9, `test-auth-lifecycle` 8/8, `test-super-admin` 13/13, `test-admin-matrix` 5/5, `test-registration-onboarding` 15/15, `test-completion` 12/12, `test-properties` 10/10, `test-slo` 9/9, `test-s3-exports`, `test-pilot` 9/9, `check:endpoints` 24/24, `verify-evidence` 3/3, `drill-kill-switches` 5/5, `drill:incident`, `rehearse:key-rotation` 5/5, `challenge` 7/7, `build-dossier` 16/16 + `sim-30d` 9/9) — **ALL PASS**
- Live PostgreSQL suites, Docker build, Trivy, Gitleaks container, and Playwright E2E/Axe (loopback `webServer` port binding) require CI or non-sandboxed local Docker/PostgreSQL runtime.
