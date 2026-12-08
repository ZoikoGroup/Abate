# Zoiko Abate — Complete End-to-End Platform Documentation and Demo Guide

**Document Version:** 3.0.0  
**Last Verified Against Codebase:** 2026-12-08  
**Architecture Specification Baseline:** `ZAB-ENG-001 v1.0` & `ZAB-WEB-URL-001 v1.0`  
**Canonical Repository:** `Abate` (TypeScript Modular Monolith — React 19 / Vite 8 Frontend + Express 4 Backend + PostgreSQL 16.2 + S3/MinIO)  
**Related Guides:** [ABATE_COMPLETE_PLATFORM_DOCUMENTATION_AND_STEP_BY_STEP_DEMO.md](./ABATE_COMPLETE_PLATFORM_DOCUMENTATION_AND_STEP_BY_STEP_DEMO.md) · [ABATE_FULL_STEP_BY_STEP_GUIDE.md](./ABATE_FULL_STEP_BY_STEP_GUIDE.md) · [ABATE_COMPLETE_IMPLEMENTATION_TRACKER.md](./ABATE_COMPLETE_IMPLEMENTATION_TRACKER.md) · [docs/openapi.json](./docs/openapi.json)

> **Verification & Honesty Standard:** Every file path, component, API endpoint, database table, PostgreSQL role, migration, environment variable, and test command in this guide has been verified directly against the repository source code as of `2026-12-08`. Where a capability is dev/test-scoped, pending external human governance sign-off, or intentionally excluded from v1 (such as `/pricing` and `/vault/*`), this guide states so explicitly.

---

## Table of Contents

1. [Section 1: Introduction to Abate](#section-1-introduction-to-abate)
2. [Section 2: Complete System Architecture](#section-2-complete-system-architecture)
3. [Section 3: User Roles and Permissions](#section-3-user-roles-and-permissions)
4. [Section 4: Complete End-to-End User Journey](#section-4-complete-end-to-end-user-journey)
5. [Section 5: Explain Every Major Feature in Detail](#section-5-explain-every-major-feature-in-detail)
6. [Section 6: Database and Migration Explanation](#section-6-database-and-migration-explanation)
7. [Section 7: Complete API Documentation](#section-7-complete-api-documentation)
8. [Section 8: Security and Privacy](#section-8-security-and-privacy)
9. [Section 9: Phase-by-Phase Implementation](#section-9-phase-by-phase-implementation)
10. [Section 10: Complete Demo Preparation](#section-10-complete-demo-preparation)
11. [Section 11: Complete Frontend and Backend Mapping](#section-11-complete-frontend-and-backend-mapping)
12. [Section 12: Error Handling and Troubleshooting](#section-12-error-handling-and-troubleshooting)
13. [Section 13: Testing and Verification](#section-13-testing-and-verification)
14. [Section 14: Complete Project Status](#section-14-complete-project-status)
15. [Section 15: Final Platform Walkthrough](#section-15-final-platform-walkthrough)

---

## Section 1: Introduction to Abate

### 1.1 What Is Zoiko Abate?
**Zoiko Abate** is an enterprise **workplace psychosocial-risk assurance and work-design infrastructure platform**. Its governing thesis is summarized in six words embedded across the application header, tests, and architecture:

> **"Change the work. Not the worker."**

Rather than monitoring, profiling, or scoring individual employees, Abate ingests strictly minimized, pseudonymized work-interval and calendar-cadence metadata from approved enterprise systems, compiles cohort-level aggregate indicators through a fail-closed privacy gate, and guides organizations through an auditable, version-bound risk-control lifecycle — from hazard identification and organizational cause attribution through control approval, implementation verification, and cryptographically verifiable evidence export.

### 1.2 Why Was Abate Developed & What Problems Does It Solve?
Modern professional-services and enterprise employers face a growing structural conflict:
1. **Regulatory & Duty-of-Care Pressure:** Workplace health and safety frameworks increasingly treat systemic psychosocial hazards (chronic out-of-hours intrusion, unbuffered workload surges, role ambiguity, and poorly governed AI rollouts) as employer-managed organizational risks.
2. **Surveillance Backlash & Privacy Liability:** Conventional "workplace analytics" tools scrape screenshots, keystrokes, email text, or personal health reasons — creating GDPR/privacy liability, chilling employee trust, and turning safety tools into surveillance machinery.
3. **Unverifiable Compliance Claims:** Spreadsheets and static surveys cannot prove whether an organizational control actually reduced systemic workload friction, whether risk was merely shifted onto an adjacent team ("transfer of risk"), or whether an exported board/regulator report was altered after the fact.
4. **Conflation of Productivity with Safety:** Organizations introducing AI tools frequently claim productivity gains prove employee stress was reduced, even when underlying psychosocial hazards remain open.

### 1.3 Who Uses the Platform?
Abate serves four strictly separated operational tiers plus an offline release authority (`docs/architecture/ADR-007-admin-model-stepup-foureyes.md`):
- **Customer Governance & Risk Teams (Tenant Domain Users):** Risk Owners, Control Owners, Approvers, Reviewers, Risk Reviewers, Implementation Owners, DPOs / Privacy Officers, Outcome Analysts, Ingestion Operators, Worker Representatives, and Read-Only Viewers.
- **Customer Tenant Administrators (`EMPLOYER_ADMIN`):** Manage their own organization's users, effective-dated role memberships, OIDC invitations, org hierarchy, source connectors, retention policies, legal holds, and rights requests — without gaining automatic hazard/control approval power.
- **Zoiko Platform Super Administrators (`SUPER_ADMIN`):** Provision and manage tenants, bootstrap first Tenant Admins, govern sector pack launches, manage four-eyes approvals, configure entitlements/quotas, and review immutable platform audit logs — with **zero database-level access to any tenant's business data**.
- **Zoiko Operations & Support Engineers (`OPS_SUPPORT`):** Monitor SLOs, connector freshness, dead-letter queues, kill switches, and verify tenant-generated signed diagnostic receipts — with **zero tenant impersonation**.
- **External Auditors / Regulators:** Independently verify exported Merkle-tree SHA-256 evidence packages offline in a browser (`AuditVerifierTab.tsx`) or via CLI (`backend/tools/verify-evidence.ts`) without needing an Abate account.

### 1.4 Main Objectives & What Makes Abate Different
1. **Physical Data Minimization at the Boundary:** Unallowlisted surveillance fields (`screenshotUrl`, `sickReason`, `windowTitle`, `keystroke_tracker_payload`, etc.) are rejected before persistence with **zero database or log trace**.
2. **Deterministic Cohort Privacy Gate:** Every employer-facing analytics read passes through a single read path (`released_artifact`) enforcing a minimum cohort floor (`n >= 10`), minimum reporting window (`>= 28 days` for Class B/C), parent/child residual protection (`>= 5`), overlap symmetric-difference protection (`>= 5`), and tenant-wide advisory serialization — returning an identical uniform `UNAVAILABLE` (`NOT_AVAILABLE`) body for every suppression reason and **never exposing contributor counts**.
3. **Strict Two-Plane Separation:**
   - **Plane A — Risk Assurance & Duty of Care:** Authoritative psychosocial hazards, organizational causes, version-bound controls, verification evaluations, and tamper-evident evidence packages.
   - **Plane B — Work-Design Outcomes & Governed AI Change:** Cohort operational performance metrics and 8-stage AI rollout assessments, feature-flagged off by default, isolated onto a dedicated PostgreSQL role (`abate_performance`), and blocked by both TypeScript and PostgreSQL triggers from ever modifying Plane A risk dispositions or control states.
4. **Bounded, Draft-Only AI & Fenced Actions:** AI reads only released artifacts (never raw work facts or identity maps), passes through 6 deterministic validators (region/provider allowlist, strict schema, prohibited inference, citation fidelity, numeric fidelity, control catalog eligibility), produces non-binding `PROPOSED` drafts only, and sits behind independent kill switches and atomic per-tenant monthly budgets. External actions require short-lived HMAC grants and monotonic fencing tokens.
5. **Cryptographic Evidence & Anti-Resurrection:** Exported evidence bundles carry canonical JSON SHA-256 item digests, Merkle root + inclusion proofs, and manifest hashes. Data deletion writes digest-only tombstones and enforces a PostgreSQL `BEFORE DELETE` trigger (`work_fact_purge_guard`) that respects legal holds and prevents re-ingested or backup-restored records from resurrecting erased data.

### 1.5 Simple Plain-Language Summary
Think of Abate as a **workplace safety cockpit with hard mechanical safety locks**:
- Work systems send only high-level timing metadata (never who typed what, never screen captures, never health notes).
- Abate immediately replaces worker identifiers with irreversible tenant-scoped pseudonyms and locks the mapping in a separate vault role.
- Before showing any team metric, a strict privacy compiler checks that the group has at least 10 people and cannot be cross-subtracted to expose anyone. If a data source goes offline, Abate marks it **Out of Date (`STALE`)** — never pretending silence means "zero overwork."
- When a team metric reveals systemic after-hours overload, managers log a **Hazard**, attribute it to **work design** (like unbuffered handoffs — never blaming a person), draft a **Control**, get a **version-locked Approval** from a separate approver, record **Implementation Evidence**, and **Verify** that the fix worked without pushing overload onto an adjacent team.
- Every step is written to an append-only audit log and can be sealed into a tamper-evident evidence package that any auditor can verify offline.

---

## Section 2: Complete System Architecture

Abate is implemented as a **strictly layered TypeScript modular monolith** (`adr/ADR-000-typescript-stack.md`) designed so domain boundaries are enforced simultaneously by TypeScript module lint rules (`backend/tools/lint-boundaries.ts`), HTTP route separation, and **10 distinct non-superuser PostgreSQL 16.2 roles** with `FORCE ROW LEVEL SECURITY`.

### 2.1 High-Level Component Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Client (React 19 + Vite 8 / Nginx 1.28)"]
    PUB["Public Site & URL Router\nurlArchitecture.ts (ZAB-WEB-URL-001)"]
    AUTHUI["Auth & Onboarding Screens\nLogin / Invite / TenantSelect / DemoRequest"]
    WSUI["Customer Workspace (16 Tabs)\nDashboard, Ingestion, Analytics, Hazards,\nRetention, AI, Outcomes, Sector, Verifier, TenantAdmin"]
    SAUI["Super Admin Console\nSuperAdminConsole.tsx (10 Sections)"]
    DEMOUI["Guided Live Demo Console\nLiveDemoConsole.tsx (12 Steps)"]
    APICLI["Typed API Client\nfrontend/src/api/client.ts\n+ openapi.generated.ts (174 paths)"]
  end

  subgraph Edge["HTTP Perimeter (Express 4 — backend/src/index.ts)"]
    MW["Security Headers, CORS, CSP, Compression,\nRate Limiter, Telemetry Scrubbing,\nHttpOnly Cookie -> CookieSession Translator"]
    ROUTES["11 Route Modules\nauth, ingest, control, lifecycle, ai-actions,\nplanes, sector-work, tenant-admin, admin, ops"]
    CMD["Command Pipeline\nplatform/command.ts (runCommand:\nIdempotency + Audit + Outbox Atomic TX)"]
  end

  subgraph Domains["14 Domain Modules (backend/src/domains/)"]
    D1["tenant (Auth, RBAC, Orgs)"]
    D2["ingest + work (Contracts, HMAC Pseudonym)"]
    D3["measure + privacy (Deterministic Compiler)"]
    D4["control (BE-007 State Machine, Verify)"]
    D5["lifecycle (Packs, Retention, Holds, Evidence, Sector)"]
    D6["ai + actions (6 Validators, Grants, Fencing)"]
    D7["performance + aichange (Plane B, 8-Stage)"]
    D8["support (Zero-Impersonation Diagnostics)"]
  end

  subgraph Workers["Background Services (backend/src/worker/)"]
    DAEMON["Worker Daemon (daemon.ts)"]
    OUTBOX["Outbox Publisher (FOR UPDATE SKIP LOCKED,\nInbox Dedupe, DLQ after 5 attempts)"]
    RETEXEC["Retention Executor (Scheduled Tombstone Purge)"]
  end

  subgraph Data["Persistence & Storage Layer"]
    PG[("PostgreSQL 16.2\n10 NOBYPASSRLS Roles + FORCE RLS\n32 Migrations (0001..0095)\n(or memDb in-memory fallback in local/test)")]
    OBJ[("ObjectStore (S3 / MinIO)\nContent-Addressed Evidence & Tombstones\nSigV4 + SSE/KMS + Signed Download Tokens")]
    EXTAI["External / Mock Model Provider\n(Region-Pinned + SSRF Guarded)"]
    SMTP["SMTP Mailer (platform/mailer.ts)\nInvitations & Demo Acks"]
  end

  PUB --> APICLI
  AUTHUI --> APICLI
  WSUI --> APICLI
  SAUI --> APICLI
  DEMOUI --> APICLI
  APICLI -->|HTTPS / JSON + HttpOnly Cookies + CSRF| MW
  MW --> ROUTES
  ROUTES --> CMD
  CMD --> Domains
  Domains --> PG
  D5 --> OBJ
  D6 --> EXTAI
  D1 --> SMTP
  DAEMON --> OUTBOX
  DAEMON --> RETEXEC
  OUTBOX --> PG
  RETEXEC --> PG
  RETEXEC --> OBJ
```

### 2.2 Frontend Architecture (`frontend/`)
- **Stack:** React `19.3.1`, TypeScript `~7.0.2` (dual-verified against TypeScript `5.9.3` for IDE parity), Vite `8.3.5`, `oxlint 1.89.0`, production Nginx `1.28.0-alpine-slim` serving on container port `8080` (mapped to host `5173`).
- **Routing (`frontend/src/routing/urlArchitecture.ts`):** Implements `ZAB-WEB-URL-001 v1.0`, managing canonicalization (lowercase kebab-case, trailing-slash normalization, `/platform/overview` -> `/platform` redirect), 81 cataloged public/consultation routes + 14 dynamic patterns, strict `404` exclusions (`/pricing`, `/cookie-settings`, `/vault*`), `/app/*` workspace deep-link resolution, and dynamic `applyDocumentMetadata()` (updating `<title>`, `description`, `robots`, Open Graph `og:*`, `<link rel="canonical">`, and JSON-LD `Organization` / `WebSite` / `BreadcrumbList` / `Article`).
- **Application Shell (`frontend/src/App.tsx`):** Code-splits all 16 workspace tabs, `SuperAdminConsole`, and `LiveDemoConsole` via `React.lazy` + `<Suspense>`. Drives workspace tab visibility from server-computed `allowedNav` returned by `GET /api/v2/me` (and `GET /api/v2/admin/me` for Super Admin).
- **API Client (`frontend/src/api/client.ts`):** Centralized `fetch` wrapper with `credentials: "same-origin"`, automatic `Idempotency-Key` / `If-Match` / `X-Csrf-Token` / `X-Admin-Csrf` propagation, structured `ApiError` capturing `code`, `requestId` (including `X-Request-Id` header fallback on non-JSON errors), `fields`, and `Retry-After`, and compile-time path verification against `frontend/src/api/openapi.generated.ts` (174 paths, 149 client call sites).

### 2.3 Backend Architecture (`backend/src/`)
- **Entrypoint (`backend/src/index.ts`):** Express 4 HTTP server registering ordered security middleware, health/discovery/metrics routes, tenancy/release endpoints, and 10 modular route registrars (`routes/auth.ts`, `routes/ingest.ts`, `routes/control.ts`, `routes/lifecycle.ts`, `routes/ai-actions.ts`, `routes/planes.ts`, `routes/sector-work.ts`, `routes/tenant-admin.ts`, `routes/admin.ts`, `routes/ops.ts`).
- **Command Execution Pipeline (`backend/src/platform/command.ts`):** `runCommand()` executes every state-changing operation atomically inside one database transaction:
  1. Claims `(tenant_id, operation, idempotency_key)` in `idempotency_record` using `INSERT ... ON CONFLICT DO NOTHING`; concurrent/duplicate calls verify `request_hash` (replaying saved response on exact match or returning `409 CONFLICT` on payload tamper).
  2. Executes domain logic.
  3. Appends an immutable `audit_event` row.
  4. Writes reference-only `outbox_event` rows (never raw payloads).
  5. Marks `idempotency_record.status = 'DONE'` and caches `(response_status, response_body)`.
- **Domain Isolation:** 14 self-contained domain packages under `backend/src/domains/` checked in CI by `backend/tools/lint-boundaries.ts` (forbidding session-wide `SET app.tenant_id`, forbidding AI from importing `domains/measure` or calling `withProtectedCompute`, forbidding Plane B `domains/performance` from importing Plane A `domains/control`, and forbidding HTTP route handlers from calling `withProtectedCompute`).

### 2.4 Database & Pool Isolation Architecture (`backend/src/platform/db/with-tenant.ts`)

Abate connects to PostgreSQL 16.2 using **9 dedicated runtime connection pools** (plus `abate_privacy` defined in migration `0082` for a total of **10 non-superuser `NOBYPASSRLS` roles**). Every tenant transaction executes `SELECT set_config('app.tenant_id', $1, true)` (transaction-local GUC, automatically cleared on commit/rollback) and `SELECT set_config('app.write_plane', $1, true)` (`'A'` for assurance, `'B'` for performance):

```mermaid
flowchart TB
  subgraph Pools["Backend Connection Pools (backend/src/platform/db/with-tenant.ts)"]
    P_APP["appPool (abate_app)\nwrite_plane='A' | max:20"]
    P_ID["identityPool (abate_identity)\nidentity_map ONLY | max:5"]
    P_PC["protectedComputePool\n(abate_protected_compute)\nmetric_snapshot | max:5"]
    P_RC["releaseCompilerPool\n(abate_release_compiler)\nprivacy_* & disclosure_ledger | max:5"]
    P_PERF["performancePool (abate_performance)\nwrite_plane='B' | max:5"]
    P_WORK["workerPool (abate_worker)\noutbox/inbox/DLQ/async_job | max:5"]
    P_OPS["opsPool (abate_ops)\nkill switches & narrow views | max:5"]
    P_ADM["platformAdminPool (abate_platform_admin)\ntenant metadata, approvals, platform_audit | max:5"]
    P_MIG["migratorPool (abate_migrator)\nDDL migrations ONLY | max:5"]
  end

  subgraph PG["PostgreSQL 16.2 (FORCE RLS + Immutability & Plane-Guard Triggers)"]
    T_CORE["Tenant Core & Plane A Tables\ntenant, principal, organization, effective_membership,\nconnection, work_fact_revision, hazard, cause,\nintervention, approval, evaluation, evidence_package"]
    T_ID["Identity Vault\nidentity_map (REVOKED from abate_app & abate_worker)"]
    T_PRIV["Protected Privacy Store\nmetric_snapshot, disclosure_ledger\n(REVOKED from abate_app)"]
    T_REL["Single Read Path\nreleased_artifact (NO contributor_count)"]
    T_PLB["Plane B Store\noutcome_definition, outcome_evaluation,\nai_change_profile, ai_workdesign_assessment"]
    T_RELQ["Reliability & Async\noutbox_event, inbox_event, dead_letter_event, async_job"]
    T_PLAT["Platform Governance Store\nplatform_user, admin_approval_request,\nplatform_audit_event, demo_request, admin_session"]
  end

  P_APP --> T_CORE
  P_APP -->|Read Only| T_REL
  P_ID --> T_ID
  P_PC --> T_PRIV
  P_RC --> T_PRIV
  P_RC --> T_REL
  P_PERF --> T_PLB
  P_PERF -->|Read Only| T_CORE
  P_WORK --> T_RELQ
  P_OPS -.->|security_invoker views only| T_CORE
  P_ADM --> T_PLAT
  P_ADM -->|Metadata & bootstrap only| T_CORE
  P_MIG -.->|Schema DDL| PG
```

> **Local / Test In-Memory Parity Mode:** When PostgreSQL is unreachable AND `ABATE_REQUIRE_PG` is not `"1"` AND `APP_ENV` is `"local"` or `"test"`, `with-tenant.ts` falls back to `memDb` (`backend/src/platform/db/mem-db.ts`). Outside `local`/`test` (`staging` or `production`), `isPostgresRequired()` is **always `true`** and the server fails closed if PostgreSQL is unreachable.

### 2.5 Background Processing, Object Storage & AI Communication
- **Worker Daemon (`backend/src/worker/daemon.ts`):** Runs as a separate process (`npm run start:worker` / `abate-worker` container). Polls `outbox_event` using `FOR UPDATE SKIP LOCKED`, enforces per-consumer idempotency via `inbox_event`, detects out-of-order aggregate versions via `worker_consumer_version`, retries failed deliveries with exponential backoff, moves poison messages to `dead_letter_event` after 5 attempts (storing metadata references only), optionally runs scheduled `retention-executor.ts` (`ABATE_ENABLE_RETENTION_EXECUTOR=1`), and optionally prunes published outbox records (`ABATE_ENABLE_OUTBOX_PRUNE=1`).
- **Object Storage (`backend/src/platform/object-store.ts`):** Dual-mode `ObjectStore` (`MemoryObjectStore` for local/test; `S3ObjectStore` using native AWS Signature V4 over Node `fetch` for MinIO/AWS S3 in staging/production). Supports SSE/KMS headers (`OBJECT_STORE_SSE`, `OBJECT_STORE_KMS_KEY_ID`), bucket versioning inspection (`getBucketVersioning()`), read-after-write integrity verification (`putVerified` / `readVerified`), prefix listing (`list(prefix)` for restore tombstone discovery), tenant cache namespacing (`tenantCacheKey`), and short-lived HMAC-signed tenant download tokens (`signObjectDownloadToken` / `verifyObjectDownloadToken`).
- **Bounded AI Integration (`backend/src/domains/ai/`):** `runAiUseCase()` checks multi-level kill switches (`all_ai`, `use_case:*`, `model:*`, `provider:*`), atomically locks and checks per-tenant monthly budget (`lockBudget`), retrieves **only** approved released artifacts (`retrieve.ts`), builds bounded prompts (`prompt.ts`) enforcing `allowedInputs` and `maxInputTokens`, invokes `callModel()` (deterministic local mock or region-pinned SSRF-guarded `HttpModelProvider`), runs all **6 deterministic validators** (`validate.ts`), persists the `ai_run` row as `PROPOSED` or `REJECTED_BY_VALIDATOR`, and records `audit_event` + `ai.run.completed` outbox event.

---

## Section 3: User Roles and Permissions

Abate enforces strict **four-tier separation of duties** across authentication surfaces, database roles, and RBAC commands (`backend/src/domains/tenant/auth.ts`, `backend/src/domains/support/support-auth.ts`, `docs/architecture/ADR-007-admin-model-stepup-foureyes.md`).

### 3.1 Platform Tiers (Zero Tenant Business Data)

| Tier / Role | Auth Surface & Cookie | PostgreSQL Role | What They CAN Access & Manage | What Is Strictly PROHIBITED |
|---|---|---|---|---|
| **Super Admin (`SUPER_ADMIN`)** | `/api/v2/admin/*` via OIDC MFA Bearer or `abate_admin_session` (`SameSite=Strict`, `900s` TTL) + `X-Admin-Csrf` + `auth_time` Step-Up (`300s` window) + optional `ADMIN_IP_ALLOWLIST` | `abate_platform_admin` | Platform overview; create/edit tenants; review demo requests; send/resend first `EMPLOYER_ADMIN` bootstrap invites; suspend/offboard tenants (**four-eyes**); assign `BASELINE`/`LAUNCHED` sector packs (**four-eyes** for launched); manage named `platform_user` accounts (**four-eyes** + min-2 active `SUPER_ADMIN` deadlock guard); approve/reject `admin_approval_request` queue (no self-approval); toggle feature flags (**four-eyes** to enable); set commercial entitlements (blocks privacy-override keys) & AI monthly budget caps; request kill switches (**four-eyes**); view pseudonymous/masked tenant principals (audited on every read); view/export immutable `platform_audit_event`; read-only Release Evidence Dossier. | **ZERO database-level access** to 29 tenant business tables (`work_fact_revision`, `identity_map`, `metric_snapshot`, `released_artifact`, `hazard`, `cause`, `intervention`, `approval`, `evaluation`, `evidence_package`, `ai_run`, `audit_event`, `tenant_invitation`, etc.); cannot impersonate tenant users; cannot self-assign tenant memberships; cannot enable `PREVIEW` sector packs; cannot ratify Release Evidence Dossiers. |
| **Ops / Support (`OPS_SUPPORT`)** | `/api/v2/ops/*` via Support OIDC JWT (or dev `POST /api/v2/auth/support-token` in local/test only; tokens containing `tenant_id` are rejected) | `abate_ops` + `abate_worker` (jobs/DLQ only) | Read aggregate SLO report, request-ID telemetry, sanitized error fingerprints, operational alerts, release-readiness status, `ops_connector_health` & `ops_active_tenants` narrow `security_invoker` views, worker queue/DLQ status, per-tenant AI quota config (never tenant `ai_run` rows); toggle `ai_kill_switch`; replay dead-letter outbox events with mandatory reason; verify tenant-provided HMAC diagnostic receipts. | Zero tenant impersonation; zero access to `tenant` names, `principal`, `effective_membership`, `platform_audit_event`, `work_fact_revision`, `released_artifact`, or any tenant business table. |
| **Offline Release Authority** | Local/CI CLI (`npm --prefix backend run sign-dossier`) — no HTTP endpoint | None (file-level governance) | Reviews `evidence/release-dossier.json` and records a named human GO/NO-GO decision bound to `dossierHash`, `commitSha`, `imageDigests`, and `<=90d` expiry. | No web UI button can ratify a release. |

### 3.2 Tenant Administrator & Tenant Domain Roles (`abate_app` + `FORCE RLS`)

Every tenant API call resolves the authenticated caller's `Actor` (`principalId`, `tenantId`, active `effective_membership` rows) and evaluates `authorize(actor, command, resource, purpose)` against `PERMISSION_REGISTRY` (`backend/src/domains/tenant/auth.ts`). **Unknown commands and all 5 `PROHIBITED_PURPOSES`** (`INDIVIDUAL_SCORING`, `INDIVIDUAL_EVALUATION`, `PERFORMANCE_RANKING`, `EMPLOYEE_SURVEILLANCE`, `DISCIPLINARY_ACTION`) **fail closed with `403 FORBIDDEN`**.

| Tenant Role | Primary Responsibility | Key Authorized Commands (`PERMISSION_REGISTRY`) | Explicit Restrictions |
|---|---|---|---|
| **`EMPLOYER_ADMIN`** *(Tenant Admin)* | Customer workspace administration | Exclusive: `tenant.users.manage`, `tenant.invitations.manage`, `tenant.memberships.manage`. Shared: `tenant.organization.manage`, `tenant.sector_profile.set`, `tenant.users.read`, `tenant.audit.read`, `tenant.usage.read`, `organization.create`, `connection.admin`, `ingest.batch`, `retention.*`, `legal_hold.*`, `rights_request.erase`, `evidence.export`, `flags.manage`, `ai.run.*`, `hazard.create/manage`, `control.create/implement/verify`, `outcomes.manage`, `ai_change.manage`, `support.diagnostic.generate`. | **Excluded from `APPROVAL_ROLES`:** CANNOT approve controls (`control.approve`), CANNOT commit hazard dispositions (`hazard.disposition`), CANNOT propose/dispatch external actions (`action.propose`/`action.dispatch`), CANNOT self-assign or self-invite to `APPROVER`/`RISK_OWNER`, CANNOT deactivate self, CANNOT access any other tenant. |
| **`RISK_OWNER`** | Accountable Plane A risk & control owner | All tenant governance, ingestion, measurement, hazard, control, approval (`control.approve`), verification (`control.verify`), disposition (`hazard.disposition`), retention/holds/rights, AI execution/accept, action propose/dispatch, flags, outcomes, AI-change, and audit read commands. | Cannot manage tenant user accounts/invitations/memberships (`tenant.users/invitations/memberships.manage` are `EMPLOYER_ADMIN`-only). Cannot approve a control they own (separation of duties outside local/test). |
| **`CONTROL_OWNER`** | Designs & implements organizational controls | `organization.create`, `connection.admin`, `ingest.batch`, `correction.*`, `evidence.export`, `ai.run.*`, `action.propose`, `action.dispatch`, `control.create`, `control.implement`, `hazard.create`, `hazard.manage`, `outbox.drain`, `metric.recalculate`, `outcomes.manage`, `ai_change.manage`, `support.diagnostic.generate`. | Cannot approve controls (`control.approve`), cannot verify/conclude controls (`control.verify`), cannot set hazard dispositions (`hazard.disposition`), cannot manage retention/holds/erasure or tenant users. |
| **`APPROVER`** | Independent version-bound control & disposition authority | All `READ_ROLES` commands + `control.approve`, `control.verify`, `hazard.manage`, `hazard.disposition`, `evidence.export`, `ai.run.execute`. | Cannot create/edit controls or ingest data; cannot approve own controls (separation of duties). |
| **`REVIEWER`** | Reviews causes, controls & verification evaluations | `organization.create`, `tenant.audit.read`, `connection.admin`, `ingest.batch`, `correction.*`, `evidence.export`, `ai.run.*`, `control.create`, `control.verify`, `hazard.create`, `hazard.manage`, `outbox.drain`, `metric.recalculate`, `support.diagnostic.generate`. | Cannot approve controls (`control.approve`), cannot commit hazard dispositions, cannot manage Plane B outcomes/AI-change or tenant users. |
| **`RISK_REVIEWER`** *(Plane A Specialist)* | Strictly Plane A verification & closure (Phase 7 separation) | All `READ_ROLES` commands + `tenant.audit.read`, `evidence.export`, `ai.run.execute`, `control.verify`, `hazard.manage`, `hazard.disposition`. | **Zero Plane B write authority** (`outcomes.manage` and `ai_change.manage` denied). |
| **`OUTCOME_ANALYST`** *(Plane B Specialist)* | Strictly Plane B work-design outcomes & AI-change (Phase 7 separation) | All `READ_ROLES` commands + `ai.run.execute`, `outcomes.manage`, `ai_change.manage`. | **Zero Plane A closure authority** (`control.approve`, `control.verify`, `hazard.disposition` denied; `computeAllowedActions` returns `[]` on Plane A controls). |
| **`IMPLEMENTATION_OWNER`** | Records control rollout execution | All `READ_ROLES` commands + `control.implement`. | Cannot create, edit, approve, or verify controls. |
| **`DPO` / `PRIVACY_OFFICER`** | Retention, legal holds, GDPR Art 17 erasure & audit oversight | All `READ_ROLES` commands + `tenant.users.read`, `tenant.audit.read`, `tenant.usage.read`, `evidence.export`, `retention.class.set`, `retention.run`, `legal_hold.place`, `legal_hold.release`, `rights_request.erase`. | Cannot modify hazards/controls/approvals or manage tenant user memberships. |
| **`INGESTION_OPERATOR`** | Manages source connectors & batch ingestion | `connection.admin`, `ingest.batch`. | No read/write access to hazards, controls, audit logs, or retention. |
| **`VIEWER` / `WORKER_REP`** | Read-only stakeholder & workforce representation | Strictly `READ_ROLES` (`connection.read`, `receipt.read`, `jurisdiction.read`, `entitlements.read`, `policy.read`, `evidence_package.read`, `retention.read`, `ai.run.read`, `ai.kill_switch.read`, `action.read`) + reading released cohort analytics and hazards. | Zero mutating permissions (`computeAllowedActions` returns `[]`). |

### 3.3 Server-Driven Navigation & Action Gating
- `GET /api/v2/me` returns `allowedNav` (filtering which tabs appear in `App.tsx`) and `allowedActions` (computed via `computeAllowedActions` in `domains/tenant/auth.ts`).
- `GET /api/v2/controls/:id` returns control-specific `allowedActions` (computed via `computeAllowedActions` in `domains/control/state-machine.ts`) based on both `(state, role)` and approval/receipt state — consumed by `ApproveButton.tsx` and `HazardControlLifecycleCard.tsx`.
- `GET /api/v2/admin/me` returns Super Admin `allowedNav` and `allowedActions` controlling all 10 sections of `SuperAdminConsole.tsx`.

---

## Section 4: Complete End-to-End User Journey

This section traces every real workflow implemented in Abate from the moment a browser opens the application through termination of the session.

### Step 1: Opening the Application & Public Site / URL Resolution
1. **User Action:** User navigates to `/`, `/platform`, `/risk-assurance`, `/trust`, `/pricing`, `/app/risk-assurance`, or any URL.
2. **Frontend Screen / Component:** `frontend/src/App.tsx` -> `resolveUrlPath()` & `applyDocumentMetadata()` (`frontend/src/routing/urlArchitecture.ts`) -> renders `PublicSitePage.tsx`, `NotFoundScreen.tsx`, `LoginScreen.tsx`, or the Workspace Shell.
3. **Internal Frontend Processing:**
   - Normalizes pathname (lowercase, strips trailing slashes). If `/platform/overview` or non-canonical casing/trailing slash, replaces URL to canonical path.
   - Updates `<title>`, `<meta name="description">`, `<meta name="robots">` (`noindex, nofollow` on `/app/*`, auth, forms, 404), Open Graph `og:*` tags, `<link rel="canonical">`, and JSON-LD structured data.
   - If pathname is `/pricing`, `/cookie-settings`, `/vault*`, or unknown -> renders `NotFoundScreen.tsx` (real 404 UX, never redirects to homepage).
   - Bootstraps system metadata in parallel (`fetchSystemMetadata`).
4. **Backend APIs Called:** `GET /api/health`, `GET /api/info`, `GET /api/v2/auth/oidc/config`.
5. **Backend Service:** `backend/src/index.ts` (`getObjectStore().health()`, `checkPgHealthSafe()`, `getWorkerMetrics()`) and `backend/src/routes/auth.ts` (reads `loadConfig()`).
6. **Database Operation:** `SELECT 1` health probe on PostgreSQL (or reports `mode: "memory"` in local fallback).
7. **Validation & Security Checks:** Security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), `X-Robots-Tag: noindex, nofollow` on `/api/*`.
8. **Response Returned:** `200 OK` JSON with `status`, `database.mode`, `objectStore.mode`, `worker.state`, `constitutionalBoundaries`, and `devTokenEnabled` / OIDC configuration.
9. **What User Sees Next:** Public documentation page (if on a public URL), real 404 page (if excluded/unknown), Login screen (if OIDC/hardened or `/login`), or auto-authenticated dev workspace (if `local`/`test` dev mode on `/`).
10. **Next Step:** User requests a pilot demo (`/request-demo`), accepts an invitation (`/invite/accept`), or signs in (`/login`).

> **Transparency Note on Public Forms:** `/request-demo` (`DemoRequestScreen.tsx`) persists requests to the backend via `POST /api/v2/public/demo-requests`. Other public marketing/consultation forms inside `PublicSitePage.tsx` (`/contact`, `/request-pilot`, `/contact/procurement`, `/support/request`, `/trust/data-rights/request`, `/security/review-request`, `/participate`) validate the no-employee-data attestation client-side and navigate to their respective confirmation page without calling a backend persistence endpoint.

---

### Step 2: Public Pilot Demo Intake (`/request-demo`)
1. **User Action:** Prospective customer fills out work email, full name, organization name, preferred data region (`eu-west-2`, `eu-central-1`, `us-east-1`, `ap-southeast-2`), area of interest, checks consent + *"no employee personal data"* attestation, and submits.
2. **Frontend Component:** `frontend/src/components/DemoRequestScreen.tsx`.
3. **Internal Frontend Processing:** Calls `submitDemoRequest()` (`frontend/src/api/client.ts`). Preserves form inputs on validation failure.
4. **Backend API Called:** `POST /api/v2/public/demo-requests`.
5. **Backend Route / Service:** `backend/src/routes/auth.ts` -> `withPlatformAdmin` -> `sendDemoRequestAck()` (`backend/src/platform/mailer.ts`).
6. **Database Operation:** `INSERT INTO demo_request (...) VALUES (...)` with `status = 'PENDING'` (using `abate_platform_admin`).
7. **Validation & Security Checks:** Strict Zod `.strict()` validation; rejects any unallowlisted field; enforces `consentGiven === true` and `noEmployeeDataConfirmed === true` (mirrored by DB `CHECK` constraints in `0095`).
8. **Response Returned:** `201 Created` `{ id, status: "PENDING", createdAt, emailDelivery }`.
9. **What User Sees Next:** Confirmation receipt with request ID, status `PENDING`, and confirmation that no employee data was collected.
10. **Next Step:** A Platform Super Admin reviews the demo request and provisions the tenant.

---

### Step 3: Super Admin Login, Step-Up Auth & Tenant Provisioning
1. **User Action:** Platform Super Admin signs in via the **Super Admin / Platform Console** tab in `LoginScreen.tsx` (dev operator name in local/test, or OIDC MFA JWT exchange in staging/prod), completes Step-Up MFA, reviews the demo request in `Tenants & Onboarding`, creates a new tenant, and issues a single-use bootstrap invite to the customer's first `EMPLOYER_ADMIN`.
2. **Frontend Components:** `LoginScreen.tsx` -> `SuperAdminConsole.tsx` + `AdminDialogs.tsx` (`StepUpAuthDialog`, `ConfirmWithReasonDialog`, `FourEyesApprovalDialog`).
3. **Internal Frontend Processing:** Calls `requestSuperAdminToken()` (dev) or `POST /api/v2/admin/session/oidc/exchange` (OIDC), then `fetchAdminMe()`, `fetchAdminOverview()`, `fetchAdminTenants()`, `fetchAdminDemoRequests()`, `verifyAdminStepUp()`, `createAdminTenant()`, and `sendTenantBootstrapInvite()`. Attaches `X-Admin-Csrf` header read from `abate_admin_csrf` cookie on all mutations.
4. **Backend APIs Called:** `POST /api/v2/auth/super-admin-token` (dev) or `POST /api/v2/admin/session/oidc/exchange`, `POST /api/v2/admin/session/step-up`, `GET /api/v2/admin/me`, `GET /api/v2/admin/demo-requests`, `POST /api/v2/admin/tenants`, `POST /api/v2/admin/tenants/:tenantId/bootstrap-invite`.
5. **Backend Route / Service:** `backend/src/routes/admin.ts` + `backend/src/domains/support/support-auth.ts` + `backend/src/platform/mailer.ts`.
6. **Database Operations (`abate_platform_admin`):**
   - Registers session in `admin_session`.
   - Inserts `tenant` (state `PROVISIONED` or `INVITED`), root `organization`, `tenant_sector_setting`, and `platform_tenant_invite` (storing SHA-256 `token_hash` and `email_hash` + `masked_email`, never plaintext token).
   - Updates `demo_request.status = 'PROVISIONED'` and appends immutable `platform_audit_event`.
7. **Validation & Security Checks:** `abate_admin_session` (`SameSite=Strict`, `900s` TTL) + `X-Admin-Csrf` match + optional `ADMIN_IP_ALLOWLIST` + recent `stepUpAt` (`<= 300s`) + `PREVIEW` sector packs blocked (`403 FORBIDDEN`).
8. **Response Returned:** `201 Created` with created tenant metadata, bootstrap invite ID, masked email, and (in local/test or dev email mode) signed invitation token / accept path `/invite/accept?token=...`.
9. **What User Sees Next:** Tenant appears in `Tenants & Onboarding` with copyable invite link/token banner; high-risk actions (Suspend, Offboard, Launched Sector Pack, Enable Flag, Kill Switch, Add/Disable `SUPER_ADMIN`) return `202 Accepted` and enter the **Four-Eyes Approval Queue** (`admin_approval_request`) requiring a second distinct `SUPER_ADMIN` to approve.
10. **Next Step:** Customer's first `EMPLOYER_ADMIN` opens `/invite/accept` to activate the workspace.

---

### Step 4: Invitation Acceptance & MFA Onboarding (`/invite/accept`)
1. **User Action:** Invited administrator (from Super Admin bootstrap invite) or invited team member (from Tenant Admin invite) opens `/invite/accept?token=...`, enters work email, provides OIDC ID token with MFA (or confirms MFA checkbox in local/test), and clicks **Accept Invitation & Activate Workspace**.
2. **Frontend Component:** `frontend/src/components/AcceptInviteScreen.tsx`.
3. **Internal Frontend Processing:** Reads `?token=`/`?invite=` query parameter, submits `acceptInvitation()` (`frontend/src/api/client.ts`).
4. **Backend API Called:** `POST /api/v2/auth/invitations/accept`.
5. **Backend Route / Service:** `backend/src/routes/auth.ts` (`verifyInviteToken`, `hashInviteToken`, `createAuthSession`, `createOidcSessionCookieToken`).
6. **Database Operations:**
   - Verifies single-use `token_hash` and `email_hash` in `platform_tenant_invite` (`withPlatformAdmin`) or `tenant_invitation` (`withTenant`).
   - Upserts `principal` and inserts active `effective_membership` (`EMPLOYER_ADMIN` for platform bootstrap invite, or assigned domain role for tenant invite).
   - Marks invite `status = 'ACCEPTED'`, transitions `tenant.state` -> `'ACTIVE'` (on bootstrap invite), inserts server-side `auth_session`, and writes `platform_audit_event` / `audit_event`.
7. **Validation & Security Checks:** Single-use token check (replay fails with `409`), expiry check, email hash match, mandatory MFA verification.
8. **Response Returned:** `200 OK` `{ accepted: true, tenantId, principalId, domainRole, subject, sessionId }` + `Set-Cookie: abate_session` (`HttpOnly; SameSite=Lax`) and `abate_csrf`.
9. **What User Sees Next:** `App.tsx` clears any logout flag, sets `COOKIE_SESSION_TOKEN`, loads the authenticated workspace (`loadTenantWorkspace`), and lands on the Dashboard.
10. **Next Step:** User navigates the workspace or signs in on subsequent visits via `/login`.

---

### Step 5: Login, OIDC PKCE Exchange, Session Creation & Tenant Selection
1. **User Action:** Returning user visits `/login`. In hardened/OIDC mode, clicks **Continue with OIDC Provider (PKCE)** (or submits an OIDC JWT). In local/test dev mode, picks a preset tenant (`Apex Legal Partners` or `Beacon Chambers`) and role (`RISK_OWNER`, `EMPLOYER_ADMIN`, `APPROVER`, etc.).
2. **Frontend Components:** `LoginScreen.tsx` -> (if >1 tenant) `TenantSelectScreen.tsx` -> (if 0 tenants or suspended) `AccessDeniedScreen.tsx`.
3. **Internal Frontend Processing:**
   - OIDC PKCE: generates verifier + S256 challenge (`createPkceAuthorizationParams`), stores in `sessionStorage`, redirects to `oidcAuthorizationEndpoint`. On return (`?code=&state=`), verifies state and calls `exchangeOidcLogin()`.
   - Calls `fetchAuthTenants()` (`GET /api/v2/auth/tenants`):
     - `0` active tenants -> transitions to `AccessDeniedScreen` with uniform non-enumerating message + `X-Request-Id`.
     - `1` active tenant -> auto-skips selector into workspace.
     - `>1` active tenants -> renders `TenantSelectScreen` radio selector; choosing a tenant calls `selectAuthTenant()`.
4. **Backend APIs Called:** `POST /api/v2/auth/oidc/exchange` (or dev `POST /api/v2/auth/token`), `GET /api/v2/auth/tenants`, `POST /api/v2/auth/select-tenant`, `GET /api/v2/me`.
5. **Backend Services:** `backend/src/routes/auth.ts`, `backend/src/platform/oidc.ts` (`verifyOidcJwt`, `verifyPkceS256`), `backend/src/platform/session-store.ts` (`createAuthSession`, `revokeAuthSession`, `validateAndTouchAuthSession`), `backend/src/domains/tenant/auth.ts` (`resolveActor`, `computeAllowedActions`).
6. **Database Operations:**
   - Queries `tenant`, `principal`, `effective_membership` to verify active status (`tenant.state !== 'SUSPENDED'`, `principal.active !== false`, active time-bounded membership).
   - Revokes any prior session (session-fixation defense), inserts new `auth_session` row with `idle_expires_at` (`+1800s`) and `absolute_expires_at` (`+28800s`), writes `audit_event`.
7. **Validation & Security Checks:** Asymmetric JWT signature (`RS256`/`ES256`/`PS256`) verified against JWKS/PEM; MFA enforced for `EMPLOYER_ADMIN` (or all users when `OIDC_MFA_POLICY=all`); every subsequent cookie request validates and slides `auth_session` in `authenticate()`.
8. **Response Returned:** `Set-Cookie: abate_session` + `abate_csrf`; `GET /api/v2/me` returns `{ principalId, tenantId, tenantName, role, memberships, allowedNav, allowedActions }`.
9. **What User Sees Next:** Workspace shell (`Navbar` + server-filtered navigation tabs + `DashboardTab`).
10. **Next Step:** Tenant Admin configures users/org units/sector pack, or Risk Owner proceeds to ingestion and risk workflows.

---

### Step 6: Tenant Admin Dashboard & Tenant Configuration (`TenantAdminTab.tsx` & `OrganizationsTab.tsx`)
1. **User Action:** `EMPLOYER_ADMIN` opens **Tenant Admin** (`/app/settings/users`) to create org units, edit/reparent units, assign/end effective-dated role memberships, issue/resend/revoke OIDC invitations, force sign-out or deactivate users, configure an approved sector pack (`GENERIC` or `LEGAL`), inspect tenant audit logs, and review AI quota usage.
2. **Frontend Components:** `TenantAdminTab.tsx` (8 sub-tabs), `OrganizationsTab.tsx`, `SectorPackSelector.tsx`, `AdminDialogs.tsx` (`ConfirmWithReasonDialog`).
3. **Internal Frontend Processing:** Prompts for mandatory audit reason on sensitive actions, generates fresh `Idempotency-Key` UUIDs, passes `If-Match` version ETags on updates, and disables `PREVIEW`/`FIXTURE` sector packs.
4. **Backend APIs Called:** `GET/POST /api/v2/tenant-admin/users/*`, `POST /api/v2/tenant-admin/memberships`, `POST /api/v2/tenant-admin/memberships/:id/end`, `GET/POST /api/v2/tenant-admin/invitations/*`, `POST /api/v2/organizations`, `PATCH /api/v2/tenant-admin/organizations/:id`, `PUT /api/v2/tenant/sector-profile`, `GET /api/v2/tenant-admin/audit`, `GET /api/v2/tenant-admin/usage`.
5. **Backend Route / Service:** `backend/src/routes/tenant-admin.ts`, `backend/src/index.ts`, `backend/src/domains/tenant/commands.ts`, `backend/src/domains/lifecycle/sector.ts`, `backend/src/platform/session-store.ts`.
6. **Database Operations (`abate_app` + `FORCE RLS`):** All mutations run through `runCommand()` updating `organization`, `principal`, `effective_membership`, `tenant_invitation`, `tenant_sector_setting`, revoking active `auth_session` rows immediately upon user deactivation or membership termination, and writing `audit_event` + `outbox_event`.
7. **Validation & Security Checks:** `authorize(actor, "tenant.users.manage")` restricts user/invite/membership mutations strictly to `EMPLOYER_ADMIN`; blocks self-deactivation; blocks self-assignment/self-invite to `APPROVAL_ROLES` (`403`); blocks `PREVIEW` packs (`403`); rejects surveillance decoy fields like `keystroke_tracker_payload` (`400`).
8. **Response Returned:** Updated entity JSON + `ETag` header (or `409 CONFLICT` on stale `If-Match` / mutated idempotency replay).
9. **What User Sees Next:** Live updated directory, invitation copy banner, sector vocabulary automatically applied across tabs, and audit trail entries.
10. **Next Step:** Register source connections and ingest minimized work-interval metadata.

---

### Step 7: Data Ingestion, Identity Pseudonymization & Work-State Ledger (`IngestionTab.tsx`)
1. **User Action:** User registers a source connection bound to an approved `source_contract` (`ZoikoTime v1.0` or `CalendarCadence v1.0`) with an expected cadence (e.g., `3600s`), sends work-interval batches (or tests duplicate replay, surveillance decoy attack, and Revision 2 correction), and manages connector lifecycle (`Pause`, `Suspend`, `Resume`, `Disconnect permanently`).
2. **Frontend Component:** `frontend/src/components/Tabs/IngestionTab.tsx`.
3. **Internal Frontend Processing:** Calls `registerConnection()`, `setConnectionState()`, `submitZoikoBatch()`, `fetchConnections()`, `fetchReceipts()`, `fetchWorkFacts()`. Displays `FRESH`/`DELAYED`/`STALE`/`NEVER_SYNCED` health badges plus the plain-language stale warning: *"We have not received data since [time]. Results that depend on it are marked out of date, not improved."*
4. **Backend APIs Called:** `GET /api/v2/source-contracts`, `POST/GET /api/v2/connections`, `POST /api/v2/connections/:id/{pause,suspend,resume,disconnect,revoke}`, `POST /api/v2/connectors/zoikotime/batches`, `POST /api/v2/connectors/calendar-cadence/batches`, `GET /api/v2/receipts`, `GET /api/v2/work-facts`.
5. **Backend Route / Service:** `backend/src/routes/ingest.ts` -> `backend/src/domains/ingest/{connections.ts, ingest-batch.ts, validate.ts, freshness.ts, webhook-auth.ts}` + `backend/src/domains/work/{pseudonym.ts, record-key.ts}`.
6. **Database Operations:**
   - Strict Zod `.strict()` schema check drops any unallowlisted field (`screenshotUrl`, `sickReason`, `windowTitle`) with **0 DB writes**.
   - Inside `runCommand()` (`abate_app`): verifies `connection.state IN ('ACTIVE','RESUMED')`; computes tenant-salted HMAC-SHA256 `subject_pseudonym` (`pseudonymize(tenantId, subjectRef)`) and `record_key_digest`; checks `deletion_tombstone` (silently skips previously purged records as duplicates so erased data never resurrects); appends immutable `work_fact_revision` rows (preserving Revision 1 when Revision 2 arrives); inserts counts-only `ingest_receipt`; advances `watermark`; updates `connection.last_success_at`; writes `audit_event` + `outbox_event`.
   - Separate isolated transaction (`withIdentity` -> `abate_identity` pool): records `(tenant_id, connection_id, source_subject_ref, subject_pseudonym)` in `identity_map` (inaccessible to `abate_app` and `abate_worker`).
   - If `revision > 1` (late correction), marks overlapping `metric_snapshot.is_stale = true` via `withProtectedCompute`.
7. **Validation & Security Checks:** `authorize("ingest.batch")`, optional HMAC-SHA256 webhook signature + replay window check (`verifyConnectorWebhookRequest`), paused/suspended/disconnected connectors refuse ingestion (`403`/`409`), `end_at > start_at` DB check constraint.
8. **Response Returned:** `200 OK` `{ id, batch_id, accepted, duplicate, rejected, conflicted, staleSnapshotsMarked }` (zero raw payload echoed).
9. **What User Sees Next:** Updated connection freshness, traceable receipt row, and append-only pseudonymized work-fact ledger showing truncated HMAC hashes and `rev 1` / `rev 2` badges.
10. **Next Step:** Compile privacy-safe cohort measurements in **Cohort Analytics**.

---

### Step 8: Deterministic Measurement & Privacy Release (`CohortAnalyticsTab.tsx`)
1. **User Action:** User selects a metric (`BOUNDARY_INTRUSION_SHARE`), cohort reference, reporting period (`>= 28 days` for Class B/C), and release class (`CLASS_A`, `CLASS_B`, `CLASS_C`), executes a semantic query, or runs the 4-button Reconstruction Lab (`n=9` floor violation, `n=10` valid release, overlap differencing `Δ=1<5`, parent/child residual `4<5`), triggers metric recalculation, or exports CSV.
2. **Frontend Component:** `frontend/src/components/Tabs/CohortAnalyticsTab.tsx` (also `CohortResult.tsx` & `CorrectionBanner.tsx`).
3. **Internal Frontend Processing:** Calls `queryRelease()`, `fetchRelease()`, `recalculateMetric()`, `downloadReleaseCsv()`. Renders `RELEASED` indicator with version, quality, freshness, interpretation, and limits; renders `STALE` with `CorrectionBanner`; renders `UNAVAILABLE` with zero hidden counts.
4. **Backend APIs Called:** `GET /api/v2/metrics/definitions`, `POST /api/v2/releases/query`, `GET /api/v2/releases/:id`, `GET /api/v2/releases/:id/export.csv`, `POST /api/v2/metrics/:id/recalculate`.
5. **Backend Route / Service:** `backend/src/index.ts` -> `backend/src/domains/privacy/{compile-release.ts, get-release.ts}` + `backend/src/domains/measure/{intervals.ts, boundary-intrusion.ts}`.
6. **Database Operations (Segregated Pools):**
   - `withReleaseCompiler` (`abate_release_compiler`) acquires tenant-wide PostgreSQL transaction advisory lock `pg_advisory_xact_lock(hashtext('privacy_release:' || tenantId))` to serialize concurrent differencing races.
   - `withProtectedCompute` (`abate_protected_compute`) resolves eligible cohort members from `effective_membership` (`valid_from <= periodEnd AND (valid_to IS NULL OR valid_to > periodStart)`).
   - Evaluates privacy rules: `memberSet.size >= 10` (`FLOOR`), `days > 0` and `days >= 28` for Class B/C (`WINDOW`), parent/child residual `>= 5` (`RESIDUAL`), symmetric difference `>= 5` (`OVERLAP`) against `disclosure_ledger`.
   - If any check fails: writes `privacy_decision (outcome='SUPPRESSED', reason_code)` and returns uniform `{ status: "UNAVAILABLE", code: "NOT_AVAILABLE" }`.
   - If checks pass: `withProtectedCompute` deduplicates `work_fact_revision` by latest revision, computes interval union and local IANA `work_tz` business-hours schedule (DST-aware), writes `metric_snapshot`. Then `abate_release_compiler` atomically inserts `privacy_decision`, `privacy_release`, `released_artifact` (explicitly omitting `contributor_count`), and `disclosure_ledger`.
   - `GET /api/v2/releases/:id` reads **only** `released_artifact` JOIN `privacy_release` (Plane A enforced).
7. **Validation & Security Checks:** Strict unknown-field rejection on `/releases/query`; `customCohortMembers` rejected outside `local`/`test`; Plane B releases refused on Plane A `/api/v2/releases/:id` (`404`); `X-Robots-Tag: noindex, nofollow` & `Cache-Control: no-store`.
8. **Response Returned:** Discriminated union `ReleaseView`: `RELEASED` (with value, unit, quality, freshness, interpretation, limits, zero contributor counts), `STALE`, or uniform `UNAVAILABLE`.
9. **What User Sees Next:** Verified aggregate indicator card (e.g., `25%` Boundary Intrusion Share) ready to originate a Plane A Hazard.
10. **Next Step:** Register a Hazard and drive the Risk Assurance lifecycle.

---

### Step 9: Plane A Risk Assurance Workflow (`HazardControlTab.tsx` — BE-007)
1. **User Action:** Risk Owner registers a Hazard linked to a `RELEASED` Plane A artifact -> proposes an organizational Cause -> Reviewer accepts the Cause -> Control Owner drafts an Intervention -> Approver commits version-bound Approval (`If-Match`) -> (optional: Material Edit bumps version and resets state to `APPROVAL_REQUIRED`, requiring fresh approval) -> Implementation Owner clicks **Start Implementation** and records an **Implementation Receipt** -> Risk Owner pins a **Verification Plan** -> Reviewer concludes Verification (`EFFECTIVE`, `PARTIALLY_EFFECTIVE`, `NOT_EFFECTIVE`, or `INCONCLUSIVE` with Next Evidence Action) -> Risk Owner commits Hazard **Disposition** (`CONTROLLED`, `VERIFIED_CLOSURE`, etc.) -> exports sealed Evidence Package (or reopens a `CLOSED` control).
2. **Frontend Components:** `HazardControlTab.tsx` + `HazardWorkspaceCard.tsx`, `HazardCausesCard.tsx`, `HazardControlLifecycleCard.tsx`, `HazardVerificationCard.tsx`, `HazardEvidenceExportCard.tsx`, `HazardRefusalLabCard.tsx`, `AiPanel.tsx`, `ApproveButton.tsx`.
3. **Internal Frontend Processing:** Sends `Idempotency-Key` + `If-Match` on approval/edit/start/reopen; displays server-resolved `applicableGates`, material diff banner, non-green honest outcome styling for `INCONCLUSIVE`, and embedded draft-only `AiPanel`.
4. **Backend APIs Called:** `POST/GET /api/v2/hazards`, `GET /api/v2/hazards/:id`, `POST /api/v2/hazards/:id/causes`, `POST /api/v2/hazards/:id/causes/:causeId/review`, `POST/GET/PATCH /api/v2/controls`, `POST /api/v2/controls/:id/{approve,start,implementation,verification/pin,verification/conclude,reopen}`, `POST /api/v2/hazards/:id/disposition`, `POST /api/v2/hazards/:id/evidence-package`.
5. **Backend Route / Service:** `backend/src/routes/control.ts` -> `backend/src/domains/control/{state-machine.ts, material.ts, verify.ts, evidence.ts}` + `backend/src/domains/lifecycle/resolve.ts`.
6. **Database Operations (`abate_app`, `write_plane='A'`):**
   - `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation`, `decision_envelope`, plus atomic `idempotency_record`, `audit_event`, and `outbox_event` via `runCommand`.
   - PostgreSQL Plane-A triggers (`hazard_plane_guard`, `intervention_plane_guard`, `evaluation_plane_guard`) verify `app.write_plane = 'A'`.
7. **Validation & Security Checks:**
   - Rejects Plane B or non-`RELEASED` artifacts on hazard creation (`400`/`409`).
   - Requires accepted cause (`REVIEWED_ACCEPTED`) before drafting control.
   - `POST /approve` enforces `authorize("control.approve")` (excludes `EMPLOYER_ADMIN`), mandatory `If-Match` version check ("v4 cannot approve v5"), `requireSeparationOfDuties`, and fails closed if `resolvePolicy()` returns `ambiguous` or `restricted` jurisdiction packs!
   - `POST /start` and `POST /implementation` re-verify `approval` hash/version AND `assertApproverAuthorityValid` (checking active `principal` and active `effective_membership` fail-closed).
   - `POST /verification/conclude` runs `evaluateSuggestion` (transfer-of-risk guard against adjacent cohorts) and `assertVerificationConcludable`.
8. **Response Returned:** `ControlDetailView` with updated `state`, `version`, `etag`, `materialHash`, `applicableGates`, `allowedActions`, `materialChanges`, and `ETag` header.
9. **What User Sees Next:** Live 7-step assurance progression chain (`Hazard -> Cause -> Control -> Approval -> Action -> Outcome -> Review`) and downloadable SHA-256 evidence package.
10. **Next Step:** Verify evidence independently or govern retention, holds, and rights requests.

---

### Step 10: Governance, Retention, Legal Holds, GDPR Art 17 Erasure & Corrections (`RetentionTab.tsx`)
1. **User Action:** DPO / Risk Owner inspects active effective-dated Jurisdiction Pack coverage, sets a `WORK_FACT` retention schedule validated against pack floor/ceiling bounds, places or releases a Legal Hold (with case reference, connection scope, reason, authorizing authority, and mandatory review date), previews or runs retention deletion, tests Dual-Gate Entitlement + Policy resolution, executes a GDPR Art 17 subject erasure request, and acknowledges late ledger corrections.
2. **Frontend Component:** `frontend/src/components/Tabs/RetentionTab.tsx`.
3. **Backend APIs Called:** `GET /api/v2/jurisdiction/{coverage,pack-versions}`, `GET /api/v2/retention`, `GET /api/v2/retention/preview`, `POST /api/v2/retention/{classes,runs}`, `POST /api/v2/legal-holds`, `POST /api/v2/legal-holds/:id/release`, `GET /api/v2/entitlements`, `GET /api/v2/policy/resolution`, `POST /api/v2/lifecycle/rights-requests`, `GET /api/v2/corrections`, `POST /api/v2/corrections/:id/acknowledge`.
4. **Backend Route / Service:** `backend/src/routes/lifecycle.ts` -> `backend/src/domains/lifecycle/{jurisdiction.ts, retention.ts, erase.ts, entitlement.ts, resolve.ts, corrections.ts}`.
5. **Database & ObjectStore Operations:**
   - `retention_class`, `legal_hold`, `retention_run`, `deletion_tombstone`, `rights_request`, `correction`, `tenant_entitlement`, `policy_pack`, `tenant_policy_binding`.
   - `purgeWithTombstones()` writes a digest-only `deletion_tombstone` row first, replicates the tombstone log to `ObjectStore` (`tombstones/<tenantId>/...`), deletes eligible unheld `work_fact_revision` rows (enforced by PostgreSQL trigger `work_fact_purge_guard`), and re-reads to stamp `verified_at`.
   - Late corrections (`POST /api/v2/corrections/ingest`) mark affected `privacy_release` rows `STALE`, mark `evidence_package` rows `SUPERSEDED`, and discard stale `PROPOSED` `ai_run` rows.
6. **Validation & Security Checks:** No silent default retention (`NO_POLICY` blocks purge until configured); `INVIOLABLE_LIFECYCLE_FEATURES` (`lifecycle.erase`, `lifecycle.holds`, `lifecycle.retention`, `evidence.export`, `evidence.verify`) can never be blocked by commercial downgrade.
7. **Response Returned:** Retention run receipt (`eligible = purged + held`, `verified`), GDPR Art 17 receipt (`deleted`, `verified`, `heldExceptions`), or dual-gate resolution (`allowed`, `reason`, `commercial`, `policy`).
8. **What User Sees Next:** Verified tombstone counts, active holds table, honest `ENTITLED`/`NOT ENTITLED` + `PERMITTED BY POLICY`/`POLICY RESTRICTED` gates, and correction acknowledgement notices.

---

### Step 11: Cryptographic Evidence Packages & Offline Verifier (`AuditVerifierTab.tsx` & `AuditTab.tsx`)
1. **User Action:** Auditor/user views tenant `audit_event` logs in **Audit Log**, or opens **Evidence Verifier** (`/app/evidence`) to list stored tenant Evidence Packages, click **Issue & Verify Live Package**, click **Verify Stored Bytes** (server ObjectStore recheck), upload or paste any JSON bundle, click **Simulate Artifact Tamper**, and inspect individual Merkle leaf inclusion proofs.
2. **Frontend Components:** `AuditVerifierTab.tsx`, `AuditTab.tsx`.
3. **Internal Frontend Processing:** Recomputes canonical JSON SHA-256 hashes and binary Merkle tree directly in the browser using `window.crypto.subtle` (WebCrypto). Explicitly refuses to claim full artifact verification if 0 artifact bytes were inline (`metadataOnly` warning).
4. **Backend APIs Called:** `GET /api/v2/audit-events`, `GET/POST /api/v2/evidence-packages`, `GET /api/v2/evidence-packages/:id`, `POST /api/v2/evidence-packages/:id/verify`.
5. **Backend Route / Service:** `backend/src/routes/lifecycle.ts` -> `backend/src/domains/lifecycle/evidence-pack.ts` + `backend/src/platform/{canonical.ts, merkle.ts, object-store.ts}`.
6. **Database & ObjectStore Operations:** Persists `evidence_package` + `evidence_item` (referencing content-addressed `object_key`), writes item bytes to `ObjectStore` via `putVerified()`, and re-reads/re-hashes stored bytes via `readVerified()` on `POST /verify`.
7. **Validation & Security Checks:** `audit_event` is protected by PostgreSQL trigger `audit_event_immutable` (`REVOKE UPDATE, DELETE`); `GET /api/v2/audit-events` requires `tenant.audit.read`; `POST /api/v2/evidence-packages` requires `evidence.export`.
8. **Response Returned:** Sealed manifest + Merkle root + server verification report `{ valid, itemsVerified, errors }`.
9. **What User Sees Next:** Green cryptographic verification banner (only when bytes, Merkle root, and manifest hash all match), red tamper alert on any 1-byte mutation, supersession links, and offline CLI command (`npx tsx backend/tools/verify-evidence.ts <bundle.json>`).

---

### Step 12: Bounded AI Execution & Safe External Actions (`BoundedAiTab.tsx` & `AiPanel.tsx`)
1. **User Action:** User asks the AI Assistant to explain a released artifact (`AiPanel`), runs the 6-button Adversarial Lab (Prompt Injection, Citation Fabrication, Numeric Tampering, Individual Inference, Parameter Mutation, Timeout Reconciliation), inspects monthly AI quota and kill switches, accepts or discards `PROPOSED` AI runs from the audit log, proposes & dispatches a fenced external action (e.g., `ticket_notification`), and reconciles `UNKNOWN_OUTCOME` action attempts.
2. **Frontend Components:** `BoundedAiTab.tsx`, `AiPanel.tsx`.
3. **Backend APIs Called:** `POST /api/v2/ai/{explain-release,draft-cause,draft-control}`, `POST /api/v2/ai/runs/:id/{accept,discard}`, `GET /api/v2/ai/{runs,quota,kill-switches}`, `POST /api/v2/actions/proposals`, `POST /api/v2/actions/:id/dispatch`, `GET /api/v2/actions`, `POST /api/v2/actions/:id/reconcile`.
4. **Backend Route / Service:** `backend/src/routes/ai-actions.ts` -> `backend/src/domains/ai/{run.ts, retrieve.ts, prompt.ts, gateway.ts, validate.ts, accept.ts, kill-switch.ts}` & `backend/src/domains/actions/{grant.ts, dispatch.ts}`.
5. **Database Operations:**
   - AI: checks `ai_kill_switch`, locks tenant monthly budget on `ai_use_case`/`ai_run`, reads **only** `released_artifact`, inserts `ai_run` (`PROPOSED` or `REJECTED_BY_VALIDATOR`), writes `audit_event` + `ai.run.completed` outbox event via `runCommand`. Accepting a run updates `ai_run` -> `ACCEPTED`, writes `decision_envelope` binding `(model_ref, prompt_version)`, and optionally creates a `PROPOSED` `cause` or `intervention`.
   - Actions: `proposeAction` verifies `tool_catalog.enabled`, active `approval`, and `intervention`, inserts `action_attempt`, mints 120-second HMAC `grantToken`. `dispatchAction` verifies grant, re-verifies approver authority + tool catalog + kill switches, acquires lease + bumps `fencing_token` (TX 1), dispatches external call outside DB TX, and records `SUCCEEDED`/`FAILED`/`UNKNOWN_OUTCOME` (TX 2). `reconcileUnknownOutcome` checks provider receipt before allowing any retry.
6. **Validation & Security Checks:** `authorize("ai.run.execute" / "ai.run.accept" / "action.propose" / "action.dispatch")`, 6 deterministic AI validators, `429` budget enforcement, `503` kill-switch containment, grant tampering/expiry rejection (`403`).
7. **Response Returned:** `AiRunView` (with validator report, citations, uncertainty), `ActionAttemptView` + `grantToken`, or reconciled receipt.
8. **What User Sees Next:** Plain-language status (`Proposed (Not accepted)` / `Rejected by checks` / `Accepted` / `Discarded`), interactive citation pills with release version, quota table, and settled action attempts.

---

### Step 13: Plane B Work-Design Outcomes & 8-Stage AI-Change Assessment (`OutcomesAiChangeTab.tsx`)
1. **User Action:** User enables `outcomes_plane_b` feature flag (or Super Admin enables via four-eyes), records a Plane B cohort outcome evaluation (with confidence, `seriesBreak` checkbox, and permitted claim), tests the Prohibited Claim Injection (`400`) & Premature AI Closure (`409`) attacks, registers an AI Change Profile, steps through the 8-stage assessment (`REGISTERED` -> `BASELINE` -> `DETECT` -> `ATTRIBUTE` -> `CONTROL` -> `VERIFY` -> `PERFORMANCE_REVIEW` -> `CLOSED`), and optionally runs **Suggest Candidate Hazards (AI Draft)**.
2. **Frontend Components:** `OutcomesAiChangeTab.tsx`, `PlaneBadge.tsx`, `PermittedClaims.tsx`.
3. **Backend APIs Called:** `GET/POST /api/v2/flags`, `GET/POST /api/v2/outcomes/definitions`, `GET/POST /api/v2/outcomes/evaluations`, `GET /api/v2/outcomes/releases/:id`, `GET/POST /api/v2/ai-changes`, `POST /api/v2/ai-changes/:id/advance`, `POST /api/v2/ai-changes/:id/suggest-hazards`.
4. **Backend Route / Service:** `backend/src/routes/planes.ts` -> `backend/src/domains/performance/{flags.ts, definitions.ts, evaluations.ts}` & `backend/src/domains/aichange/{profile.ts, assessment.ts, assistant.ts}`.
5. **Database Operations (`withPerformance` -> `abate_performance`, `write_plane='B'`):**
   - Inserts `outcome_definition`, `outcome_evaluation` (`plane = 'B'`), `ai_change_profile`, `ai_workdesign_assessment`, `audit_event`, and `outbox_event`.
   - `advanceAssessment` enforces strict linear stage order and verifies prerequisites (released baseline on `DETECT`, existing hazards on `ATTRIBUTE`, accepted causes on `CONTROL`, implemented controls on `VERIFY`, concluded verification on `PERFORMANCE_REVIEW`, and **zero open Plane A hazards/controls** on `CLOSED`).
6. **Validation & Security Checks:** Prohibited claim filter blocks *"reduces employee stress"* or *"mitigates hazard"* (`400`); PostgreSQL Plane-A triggers prevent `abate_performance` (`write_plane='B'`) from ever updating `hazard.disposition`, `intervention.state`, or `evaluation.outcome`; `If-Match` version locking on stage advance.
7. **Response Returned:** Recorded `OutcomeEvaluationView` or updated `AiWorkDesignAssessmentView`.
8. **What User Sees Next:** Side-by-side Plane A Assurance vs Plane B Performance cards with standing rule *"These results do not change the status of any risk above"*, accessible `<ol>` stage tracker (`Done` / `Current` / `Locked`), and `PermittedClaims` statutory disclaimer.

---

### Step 14: Sector Pack Work-Design Rules, Operations & Live Demo Console
- **Sector Pack Tab (`SectorPackTab.tsx`, visible only when a non-`GENERIC` pack such as `LEGAL` is active):** Calls `GET /api/v2/sector/work-items`, `POST /api/v2/sector/work-items/fatigue-check`, and `POST /api/v2/sector/work-items/map` (`routes/sector-work.ts` + `domains/sector-work/rule-engine.ts`). Evaluates pack-declared cohort fatigue rules and rejects sector-forbidden fields (e.g., privileged client billing or clinical diagnoses) while rendering 100% pack-driven vocabulary.
- **Operations & Support Tab (`OperationsTab.tsx`):** Tenant users generate signed, content-free diagnostic receipts (`POST /api/v2/support/diagnostic-receipts`). Support operators authenticate separately (`POST /api/v2/auth/support-token` in dev or Support OIDC JWT) to inspect live SLOs (`/api/v2/ops/slo`), connector lag (`/api/v2/ops/connectors`), alerts (`/api/v2/ops/alerts`), worker queue & DLQ replay (`/api/v2/ops/jobs`, `/api/v2/ops/dead-letters/:id/replay`), 5 live kill switches (`/api/v2/ops/kill-switches`), release readiness (`/api/v2/ops/release-readiness`), and read-only Release Evidence Dossier (`/api/v2/release/dossier`).
- **Live Demo Console (`LiveDemoConsole.tsx`, dev/test only):** Runs an interactive 12-step live HTTP walkthrough with full request/response wire inspection and cURL export.

---

### Step 15: Logout & Session Termination
1. **User Action:** User clicks **Sign Out** (current session) or **End All Sessions** (all devices) in `Navbar.tsx` (or **Sign Out** in `SuperAdminConsole.tsx`).
2. **Frontend Component:** `App.tsx` (`handleSignOut`, `handleSignOutEverywhere`, `clearProtectedClientState`).
3. **Internal Frontend Processing:** Reads `abate_csrf` cookie, sends `X-Csrf-Token`, clears all React state, sets `sessionStorage.setItem("abate_logged_out", "1")`, replaces browser URL to `/login`, and optionally redirects to `endSessionUrl` (RP-initiated OIDC logout). `popstate` and `pageshow` (`bfcache`) guards block back-button restoration of cached protected views.
4. **Backend APIs Called:** `POST /api/v2/auth/logout` (or `POST /auth/logout` — `GET /auth/logout` returns `405`), `POST /api/v2/auth/logout-all`, or `POST /api/v2/admin/session/logout`.
5. **Backend Route / Service:** `backend/src/routes/auth.ts` / `routes/admin.ts` -> `platform/session-store.ts` (`revokeAuthSession`, `revokeAllSubjectSessions`, `revokeAdminSession`).
6. **Database Operations:** Stamps `revoked_at` and `revoked_reason` on `auth_session` (or `admin_session`), wipes `refresh_token_hash`, and records `audit_event` (`auth.logout` / `auth.logout_all`) or `platform_audit_event`.
7. **Validation & Security Checks:** `assertLogoutCsrf` validates `Origin` and `X-Csrf-Token`; `resolveSafeLogoutRedirect` blocks open redirects (`javascript:`, protocol-relative, non-allowlisted origins).
8. **Response Returned:** `204 No Content` or `200 OK` with `Set-Cookie` headers expiring `abate_session`, `abate_csrf`, `abate_admin_session`, and `abate_admin_csrf`.
9. **What User Sees Next:** Clean `LoginScreen.tsx` at `/login` with zero residual tenant data in memory or cookies.

---

## Section 5: Explain Every Major Feature in Detail

### 5.1 Tenancy, Organizations & Idempotent Command Pipeline (Domains S01)
- **Purpose & Business Use Case:** Provides hard multi-tenant isolation and hierarchical organizational units (e.g., divisions, practice groups, regional teams) with safe retry semantics so network retries never create duplicate records.
- **Frontend:** `OrganizationsTab.tsx`, `IsolationTab.tsx`, `TenantAdminTab.tsx` (`organizations` sub-tab).
- **Backend:** `backend/src/index.ts`, `backend/src/domains/tenant/commands.ts`, `backend/src/platform/command.ts` (`runCommand`).
- **APIs:** `GET /api/v2/tenants`, `GET /api/v2/tenants/current`, `GET /api/v2/tenants/:id`, `POST/GET /api/v2/organizations`, `GET /api/v2/organizations/:id`, `PATCH /api/v2/tenant-admin/organizations/:orgId`.
- **DB Tables:** `tenant`, `principal`, `organization`, `effective_membership`, `idempotency_record`, `audit_event`, `outbox_event`.
- **Business Rules & Security:** Mandatory `Idempotency-Key` on `POST /api/v2/organizations`; exact payload hash replay returns cached `200`, mutated payload with same key returns `409`; foreign-tenant org lookup returns uniform `404` (identical to non-existent UUID); `CreateOrganizationBody.strict()` rejects surveillance fields.
- **Dependencies:** Foundation for all domains (`S02`–`S14`).

### 5.2 Four-Tier Admin Governance, Step-Up Auth & Four-Eyes Approvals
- **Purpose & Business Use Case:** Enables Zoiko staff to onboard and govern customers without ever viewing employee/business data, while giving customer Tenant Admins full self-service administration without violating hazard/control separation of duties (`ADR-007`).
- **Frontend:** `SuperAdminConsole.tsx` (10 sections), `TenantAdminTab.tsx` (8 sub-tabs), `AdminDialogs.tsx`.
- **Backend:** `backend/src/routes/admin.ts`, `backend/src/routes/tenant-admin.ts`, `backend/src/domains/support/support-auth.ts`.
- **APIs:** 35 endpoints under `/api/v2/admin/*` and 15 endpoints under `/api/v2/tenant-admin/*`.
- **DB Tables:** `platform_user`, `admin_approval_request`, `platform_audit_event`, `admin_session`, `platform_tenant_invite`, `tenant_invitation`, `tenant_entitlement`, `tenant_ai_quota_config`, `demo_request`, `auth_session`.
- **Business Rules & Security:** DB CHECK `chk_four_eyes_distinct_approver` forbids self-approval at SQL level; minimum-2 active named `SUPER_ADMIN` deadlock guard prevents lockout; `PRIVACY_OVERRIDE_KEY_RE` blocks any entitlement key attempting to weaken privacy thresholds; every principal view in Super Admin returns masked/pseudonymous IDs and writes a `platform_audit_event`; Tenant Admin cannot assign itself `APPROVER`/`RISK_OWNER`.
- **Dependencies:** `auth_session` revocation, `policy_pack` / `sector-registry.ts`, `mailer.ts`.

### 5.3 Source Connectors, Physical Minimization & Work-State Ledger (Domains S02 & S03)
- **Purpose & Business Use Case:** Ingests strictly work-timing and calendar-cadence metadata without surveillance overcollection, tracks source outages honestly (`STALE != zero work`), and preserves append-only revision history.
- **Frontend:** `IngestionTab.tsx`.
- **Backend:** `backend/src/routes/ingest.ts`, `backend/src/domains/ingest/*`, `backend/src/domains/work/*`.
- **APIs:** `GET /api/v2/source-contracts`, `POST/GET /api/v2/connections`, `POST /api/v2/connections/:id/{pause,suspend,resume,disconnect,revoke}`, `POST /api/v2/connectors/{zoikotime,calendar-cadence}/batches`, `GET /api/v2/receipts`, `GET /api/v2/work-facts`.
- **DB Tables:** `source_contract`, `connection`, `watermark`, `ingest_receipt`, `work_fact_revision`, `identity_map` (isolated on `abate_identity`), `deletion_tombstone`.
- **Business Rules & Security:** `ZoikoTimeBatchV1.strict()` and `CalendarCadenceBatchV1.strict()` reject unknown fields before DB write; `deriveConnectionHealth()` marks `STALE` when wall-clock lag exceeds `3x expected_cadence_seconds`; terminal states `DISCONNECTED`/`REVOKED` cannot be resumed; `revision > 1` appends new rows without mutating `revision = 1` and marks overlapping `metric_snapshot` rows stale.
- **Dependencies:** Feeds Measurement (`S04`), Privacy Compiler (`S06`), and Retention/Corrections (`S12`).

### 5.4 Deterministic Measurement & Privacy Release Compiler (Domains S04 & S06)
- **Purpose & Business Use Case:** Translates raw work intervals into cohort-level psychosocial risk indicators while mathematically preventing individual identification or cohort-subtraction attacks.
- **Frontend:** `CohortAnalyticsTab.tsx`, `CohortResult.tsx`.
- **Backend:** `backend/src/index.ts`, `backend/src/domains/measure/*`, `backend/src/domains/privacy/*`.
- **APIs:** `GET /api/v2/metrics/definitions`, `POST /api/v2/releases/query`, `GET /api/v2/releases/:id`, `GET /api/v2/releases/:id/export.csv`, `POST /api/v2/metrics/:id/recalculate`.
- **DB Tables:** `metric_definition`, `metric_snapshot` (`abate_protected_compute`), `privacy_decision`, `privacy_release`, `released_artifact` (single read path), `disclosure_ledger` (`abate_release_compiler`).
- **Business Rules & Security:** `n >= 10` contributor floor; `>= 28` days for Class B/C; residual `>= 5` and symmetric difference `>= 5`; tenant-wide `pg_advisory_xact_lock`; zero `contributor_count` column on `released_artifact`; uniform `{ status: "UNAVAILABLE", code: "NOT_AVAILABLE" }` suppression envelope; `abate_app` has zero SQL privilege on `metric_snapshot` and `disclosure_ledger`.
- **Dependencies:** Reads `work_fact_revision` & `effective_membership`; feeds Plane A Hazards (`S05`), Bounded AI (`S08`), and Evidence Packages (`S10`).

### 5.5 Plane A Risk Assurance: Hazard -> Control -> Verification (Domains S05 & S07)
- **Purpose & Business Use Case:** Converts cohort evidence into accountable, auditable work-design interventions with version-locked approvals and transfer-of-risk verification.
- **Frontend:** `HazardControlTab.tsx`, `hazards/*` (6 cards), `ApproveButton.tsx`.
- **Backend:** `backend/src/routes/control.ts`, `backend/src/domains/control/*`.
- **APIs:** 17 endpoints across `/api/v2/hazards/*` and `/api/v2/controls/*`.
- **DB Tables:** `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation`, `decision_envelope`.
- **Business Rules & Security:** Material edits recalculate SHA-256 `material_hash`, bump `version`, and reset `state = 'APPROVAL_REQUIRED'` (cosmetic edits preserve approval); approvals bind `(approved_version, approved_material_hash, decision_envelope)` and fail closed if bound jurisdiction policy packs are expired/restricted; approver authority is re-checked fail-closed before `/start` and `/implementation`; `INCONCLUSIVE` verification requires a Next Evidence Action and never displays a green success badge.
- **Dependencies:** Originating release (`S06`), policy resolution (`S10`), evidence export (`S10`), external action grants (`S09`).

### 5.6 Governance, Retention, Legal Holds, GDPR Art 17 & Evidence Verifier (Domains S10–S12)
- **Purpose & Business Use Case:** Proves regulatory defensibility through effective-dated jurisdiction policy packs, dual-gate commercial/policy entitlements, legal-hold-protected tombstone purges, late-correction propagation, and tamper-evident offline-verifiable evidence bundles.
- **Frontend:** `RetentionTab.tsx`, `AuditVerifierTab.tsx`, `AuditTab.tsx`, `CorrectionBanner.tsx`.
- **Backend:** `backend/src/routes/lifecycle.ts`, `backend/src/domains/lifecycle/*`, `backend/tools/verify-evidence.ts`.
- **APIs:** 18 endpoints across `/api/v2/jurisdiction/*`, `/api/v2/retention/*`, `/api/v2/legal-holds/*`, `/api/v2/entitlements`, `/api/v2/policy/resolution`, `/api/v2/evidence-packages/*`, `/api/v2/corrections/*`, `/api/v2/lifecycle/rights-requests`.
- **DB Tables:** `policy_pack`, `tenant_policy_binding`, `decision_envelope`, `retention_class`, `legal_hold`, `retention_run`, `deletion_tombstone`, `rights_request`, `correction`, `evidence_package`, `evidence_item`, `tenant_entitlement`.
- **Business Rules & Security:** Trigger `work_fact_purge_guard` refuses `DELETE` without tombstone or under active hold; `INVIOLABLE_LIFECYCLE_FEATURES` immune to commercial downgrade; `AuditVerifierTab` computes browser WebCrypto SHA-256 + Merkle proofs and refuses false-positive verification when 0 artifact bytes are inline.

### 5.7 Bounded AI & Safe Action Execution (Domains S08 & S09)
- **Purpose & Business Use Case:** Provides draft-only AI explanations and organizational hypotheses strictly grounded in released cohort evidence, plus fenced, approval-bound external notifications (e.g., ticket creation) that never double-dispatch or bypass human sign-off.
- **Frontend:** `BoundedAiTab.tsx`, `AiPanel.tsx`.
- **Backend:** `backend/src/routes/ai-actions.ts`, `backend/src/domains/ai/*`, `backend/src/domains/actions/*`.
- **APIs:** 12 endpoints under `/api/v2/ai/*` and `/api/v2/actions/*`.
- **DB Tables:** `ai_use_case`, `ai_run`, `ai_kill_switch`, `tool_catalog`, `action_attempt`, `decision_envelope`.
- **Business Rules & Security:** 6 deterministic output validators (`REGION_PROVIDER`, `SCHEMA`, `PROHIBITED_INFERENCE`, `CITATION`, `NUMERIC_FIDELITY`, `CONTROL_ELIGIBILITY`); atomic monthly budget lock (`429` + `Retry-After`); multi-scope kill switches (`503`); 120s signed action grants + monotonic `fencing_token` + `UNKNOWN_OUTCOME` reconciliation.

### 5.8 Plane B Work-Design Outcomes & 8-Stage AI-Change Assessment (Domains S13 & S14)
- **Purpose & Business Use Case:** Lets organizations evaluate operational performance metrics and govern AI tool rollouts without ever allowing productivity gains to weaken or close Plane A psychosocial-risk duties.
- **Frontend:** `OutcomesAiChangeTab.tsx`, `PlaneBadge.tsx`, `PermittedClaims.tsx`.
- **Backend:** `backend/src/routes/planes.ts`, `backend/src/domains/performance/*`, `backend/src/domains/aichange/*`.
- **APIs:** 15 endpoints under `/api/v2/flags`, `/api/v2/outcomes/*`, `/api/v2/ai-changes/*`.
- **DB Tables:** `feature_flag`, `outcome_definition`, `outcome_evaluation`, `ai_change_profile`, `ai_workdesign_assessment`.
- **Business Rules & Security:** Feature-flagged off by default (`outcomes_plane_b`); `abate_performance` pool (`write_plane='B'`); PostgreSQL triggers block Plane B writes to Plane A tables; prohibited causal claims rejected (`400`); AI-change assessment cannot advance to `CLOSED` while any linked Plane A hazard/control remains open (`409`).

### 5.9 Open Sector Pack Registry & Multi-Sector Work-Design Rules
- **Purpose & Business Use Case:** Keeps Abate's core sector-neutral (`GENERIC` baseline) while allowing validated sector packs (`LEGAL` launched; `HEALTHCARE`, `SOFTWARE_IT`, `ACCOUNTING`, `FINANCE` locked in `PREVIEW`) to supply domain vocabulary, cohort fatigue rules, and forbidden-field guardrails as pure data (`ADR-006`).
- **Frontend:** `SectorPackTab.tsx`, `SectorPackSelector.tsx`, `frontend/src/utils/{vocabulary.ts, sector-simulations.ts}`.
- **Backend:** `backend/src/routes/sector-work.ts`, `backend/src/domains/lifecycle/{sector.ts, sector-pack.ts, sector-registry.ts, packs/*}`, `backend/src/domains/sector-work/rule-engine.ts`.
- **APIs:** `GET/PUT /api/v2/tenant/sector-profile`, `GET /api/v2/sector/{work-items,rules}`, `POST /api/v2/sector/work-items/{map,fatigue-check}`, plus `/api/v2/sector/legal/matters*` aliases.
- **DB Tables:** `tenant_sector_setting`.
- **Business Rules & Security:** Packs cannot lower `privacyFloor < 10`, cannot expand AI authority, and cannot remove core forbidden surveillance fields; `PREVIEW`/`FIXTURE` packs return `403` on activation; `lint:sector-neutrality` enforces zero legal terminology in generic core files.

---

## Section 6: Database and Migration Explanation

Abate's persistence layer is designed for **PostgreSQL 16.2** (`docker-compose.yml` image `postgres:16.2-alpine`) with **32 sequential SQL migrations** (`backend/db/migrations/0001_roles.sql` through `0095_auth_sessions_invites_demo_intake.sql`), executed by `backend/tools/migrate.ts` under an advisory lock (`pg_advisory_lock(hashtext('abate-schema-migrations'))`) with SHA-256 checksum verification in `schema_migrations`.

### 6.1 How Data Moves Through the Database

```mermaid
erDiagram
  tenant ||--o{ organization : "has units"
  tenant ||--o{ principal : "has users"
  principal ||--o{ effective_membership : "holds time-bounded roles"
  organization ||--o{ effective_membership : "scopes"
  tenant ||--o{ auth_session : "tracks server sessions"
  tenant ||--o{ source_contract : "approves schemas"
  source_contract ||--o{ connection : "governs"
  connection ||--o{ ingest_receipt : "logs counts only"
  ingest_receipt ||--o{ work_fact_revision : "appends pseudonymized facts"
  connection ||--o{ identity_map : "isolated on abate_identity"
  work_fact_revision ||--o{ metric_snapshot : "computed by abate_protected_compute"
  metric_snapshot ||--o{ privacy_release : "gated by abate_release_compiler"
  privacy_decision ||--o{ privacy_release : "authorizes"
  privacy_release ||--|| released_artifact : "single read path (no counts)"
  privacy_release ||--o{ disclosure_ledger : "tracks cohort overlap"
  privacy_release ||--o{ hazard : "originates Plane A risk"
  hazard ||--o{ cause : "work-design attribution"
  cause ||--o{ intervention : "controls"
  intervention ||--o{ approval : "version + hash bound"
  intervention ||--o{ implementation_receipt : "rollout evidence"
  intervention ||--o{ evaluation : "post-period verification"
  tenant ||--o{ evidence_package : "sealed bundles"
  evidence_package ||--o{ evidence_item : "SHA-256 + object_key"
  tenant ||--o{ ai_run : "draft-only proposals"
  intervention ||--o{ action_attempt : "fenced external dispatch"
  tenant ||--o{ outcome_evaluation : "Plane B (abate_performance)"
  ai_change_profile ||--o{ ai_workdesign_assessment : "8-stage lifecycle"
  tenant ||--o{ legal_hold : "blocks deletion"
  tenant ||--o{ deletion_tombstone : "anti-resurrection digest"
  tenant ||--o{ audit_event : "append-only log"
  tenant ||--o{ outbox_event : "reliable event bus"
  outbox_event ||--o{ dead_letter_event : "after 5 failures"
```

**End-to-End Database Data Movement:**
1. **Tenancy & Auth:** A customer enters via `demo_request`, is provisioned into `tenant` + root `organization` + `platform_tenant_invite` (`abate_platform_admin`), accepts an invite creating `principal` + `effective_membership` + `auth_session` (`abate_app`), and subsequently authenticates via OIDC/cookies validated against `auth_session` on every request.
2. **Ingestion & Pseudonymization:** Approved `source_contract` + `connection` records accept batches. Valid work intervals are pseudonymized via tenant-salted HMAC-SHA256, checked against `deletion_tombstone` (preventing resurrection), and appended to `work_fact_revision` alongside counts-only `ingest_receipt` and `watermark`. The plaintext-to-pseudonym mapping is written in a separate transaction to `identity_map` by `abate_identity` (inaccessible to `abate_app` and `abate_worker`).
3. **Measurement & Privacy Gate:** `abate_protected_compute` reads `work_fact_revision` + `effective_membership` and writes `metric_snapshot`. `abate_release_compiler` holds a tenant advisory lock, validates floor/window/overlap/residual against `disclosure_ledger`, records `privacy_decision` + `privacy_release`, and publishes the safe aggregate to `released_artifact` (which has **no `contributor_count` column**).
4. **Plane A Assurance & Evidence:** `abate_app` (`write_plane='A'`) reads `released_artifact` to open `hazard`, attribute organizational `cause`, draft `intervention`, bind `approval` + `decision_envelope`, record `implementation_receipt`, pin & conclude `evaluation`, and seal `evidence_package` + `evidence_item` (with bytes stored in `ObjectStore`).
5. **Plane B Outcomes & AI Change:** `abate_performance` (`write_plane='B'`) writes `outcome_evaluation`, `ai_change_profile`, and `ai_workdesign_assessment` while holding read-only `SELECT` on Plane A tables. PostgreSQL `BEFORE UPDATE` triggers (`hazard_plane_guard`, `intervention_plane_guard`, `evaluation_plane_guard`) make it impossible for Plane B to mutate Plane A states.
6. **Audit, Outbox & Lifecycle Purge:** Every `runCommand` transaction atomically commits business rows + `idempotency_record` + append-only `audit_event` + reference-only `outbox_event`. `abate_worker` drains `outbox_event` via `FOR UPDATE SKIP LOCKED`, deduplicating in `inbox_event` and `worker_consumer_version` and routing poison items to `dead_letter_event`. Retention/GDPR erasure writes `deletion_tombstone` first before deleting unheld `work_fact_revision` rows (enforced by trigger `work_fact_purge_guard`).

### 6.2 All 10 Non-Superuser PostgreSQL Roles (`backend/db/init/01-roles.sql`)
Every role is verified in CI (`docs/db-audit.sql` queries #2 & #15) to enforce `rolcanlogin = true`, `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, and `rolcreaterole = false`:

| Role | Pool in `with-tenant.ts` | Purpose & Effective Table Scope (Post-0095) |
|---|---|---|
| `abate_migrator` | `migratorPool` (max 5) | Schema owner; runs `backend/tools/migrate.ts` DDL migrations only. |
| `abate_app` | `appPool` (max 20, `write_plane='A'`) | Web API role with `FORCE RLS`. **Revoked completely** from `metric_snapshot`, `disclosure_ledger`, `identity_map`, `platform_audit_event`. `SELECT`-only on `policy_pack`, `ai_use_case`, `tool_catalog`, `metric_definition`, `inbox_event`, `tenant_ai_quota_config`, `tenant_entitlement`, `platform_tenant_invite`. `INSERT`-only on `demo_request`. `UPDATE`/`DELETE` revoked on `audit_event`, `retention_run`, `deletion_tombstone` (except `UPDATE(verified_at)`). |
| `abate_identity` | `identityPool` (max 5) | **Isolated identity vault:** `SELECT, INSERT` on `identity_map` and `SELECT` on `tenant` only. |
| `abate_protected_compute` | `protectedComputePool` (max 5) | Reads `work_fact_revision`, `effective_membership`, `metric_definition`, `tenant`; writes `metric_snapshot`. |
| `abate_release_compiler` | `releaseCompilerPool` (max 5) | Reads `metric_snapshot`, `metric_definition`, `ai_kill_switch`, `tenant`; writes `privacy_decision`, `privacy_release`, `released_artifact`, `disclosure_ledger`. |
| `abate_privacy` | *(schema role from `0082`)* | Dedicated privacy-domain grants on `metric_*`, `privacy_*`, `released_artifact`, `disclosure_ledger`. |
| `abate_performance` | `performancePool` (max 5, `write_plane='B'`) | Writes `outcome_evaluation`, `ai_change_profile`, `ai_workdesign_assessment`, `audit_event`, `outbox_event`, `idempotency_record`. Read-only `SELECT` on `hazard`, `cause`, `intervention`, `evaluation`, `released_artifact`, `privacy_release`, `outcome_definition`, `feature_flag`, `tenant`. |
| `abate_worker` | `workerPool` (max 5) | Drains `outbox_event` (`SELECT`, `UPDATE`, `DELETE` published only), `inbox_event`, `worker_consumer_version`, `dead_letter_event`, `async_job`, and `ops_active_tenants` view. Revoked from `identity_map` and privacy tables. |
| `abate_ops` | `opsPool` (max 5) | Reads/writes `ai_kill_switch`; reads `ingest_receipt`, `outbox_event` (prune published), `dead_letter_event`, `tenant_ai_quota_config`, and `security_invoker` narrow views `ops_active_tenants` & `ops_connector_health`. Revoked from all tenant business tables and `platform_audit_event` (`0094`). |
| `abate_platform_admin` | `platformAdminPool` (max 5) | Super Admin governance role (`0094`/`0095`): manages `platform_user`, `admin_approval_request`, `platform_audit_event` (append-only), `admin_session`, `demo_request`, `platform_tenant_invite`, `tenant_ai_quota_config`, `tenant_entitlement`, `feature_flag`, `ai_kill_switch`, plus column-limited bootstrap access on `tenant`, `organization`, `tenant_sector_setting`, `principal`, `effective_membership`, `auth_session` (revoke only). **Zero grants on 29 tenant business tables.** |

### 6.3 Complete Migration Sequence (`0001`–`0095`)

| Migration File | Domain / Purpose | Key Schema, Constraints, Triggers & RLS Changes |
|---|---|---|
| `0001_roles.sql` | Foundation roles | Creates `abate_migrator`, `abate_app`, default privileges. |
| `0010_foundation.sql` | S01 Tenancy | `tenant`, `principal`, `organization` (hierarchical self-FK), `effective_membership` (`valid_to > valid_from`); `FORCE RLS` on all 4. |
| `0011_reliability.sql` | Reliability | `idempotency_record`, `audit_event` (append-only grants), `outbox_event`, `inbox_event`; `FORCE RLS`. |
| `0020_ingest_ledger.sql` | S02/S03 Ingestion | `source_contract`, `connection`, `watermark`, `ingest_receipt`, `work_fact_revision` (`end_at > start_at`); `FORCE RLS`. |
| `0030_metrics.sql` | S04/S06 Privacy | `metric_definition`, `metric_snapshot`, `privacy_decision`, `privacy_release`, `released_artifact` (no `contributor_count`), `disclosure_ledger`; `FORCE RLS`. |
| `0040_risk_control.sql` | S05/S07 Plane A | `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation` + 5 tenant indexes + `FORCE RLS`. |
| `0050_retention_jurisdiction.sql` | S12 Retention | `retention_class`, `legal_hold`, `retention_run`, `deletion_tombstone` + **`work_fact_purge_guard` trigger** (blocks deletes without tombstone or under active hold). |
| `0051_governance_evidence.sql` | S10/S11 Governance | `policy_pack`, `tenant_policy_binding`, `decision_envelope`, `evidence_package`, `evidence_item`, `rights_request`; `FORCE RLS`. |
| `0060_bounded_ai_actions.sql` | S08/S09 AI & Actions | `ai_use_case`, `ai_run`, `ai_kill_switch`, `tool_catalog`, `action_attempt` (`UNIQUE(tenant_id, effect_key)`); `FORCE RLS`. |
| `0061_phase6_hardening.sql` | AI/Evidence hardening | `evidence_item_via_package` RLS; revokes `abate_app` writes on `ai_use_case`/`tool_catalog` and deletes on `ai_kill_switch`. |
| `0062_outbox_worker_role.sql` | Worker role | Creates `abate_worker` + `outbox_event`/`inbox_event` RLS & grants. |
| `0063_corrections.sql` | Late corrections | `correction` (`revision > 1`, `affected_end > affected_start`); `FORCE RLS`; revokes `DELETE`. |
| `0064_single_pack_catalog.sql` | Unified pack catalog | Retargets `retention_class` FK to `policy_pack(pack_key, version)` and drops legacy `jurisdiction_pack`. |
| `0070_outcomes_ai_change.sql` | S13/S14 Plane B | `feature_flag`, `outcome_definition`, `outcome_evaluation` (`CHECK(plane='B')`), `ai_change_profile`, `ai_workdesign_assessment`; adds `plane` columns and **3 Plane-A triggers** (`assert_plane_a`) + `assert_outcome_class_immutable`. |
| **`0080_worker_daemon.sql`** | Durable worker & DLQ | Adds `attempts`, `next_retry_at`, `last_error`, `state` (`PENDING/PROCESSING/PUBLISHED/DEAD_LETTER`) + polling index `idx_outbox_event_poll` to `outbox_event`; creates reference-only `dead_letter_event` with `FORCE RLS`. |
| **`0081_phase2_identity_map.sql`** | Identity isolation | Creates `abate_identity` role and `identity_map` (`uq_identity_map_source`, `uq_identity_map_pseudo`, `FORCE RLS`); revokes `abate_worker`. |
| **`0082_phase3_privacy_roles.sql`** | Privacy role | Creates `abate_privacy`; revokes `abate_worker` from all privacy/measurement tables. |
| **`0082_rls_guc_fix_and_indexes.sql`** | RLS GUC alignment + perf | Fixes Phase 7 RLS policies to read `app.tenant_id` (matching `with-tenant.ts`); adds **9 hot-path composite indexes** on `effective_membership`, `audit_event`, `work_fact_revision`, `ingest_receipt`, `disclosure_ledger`, `privacy_decision`, `outbox_event`. |
| **`0083_least_privilege_grants.sql`** | Least privilege | Revokes `abate_app` writes on `inbox_event` & `metric_definition`; enables RLS on `metric_definition`. |
| **`0083_manifest_perf_indexes.sql`** | Manifest-scale perf | Adds composite indexes for 400k+ facts/week (`idx_work_fact_tenant_kind_window`, `idx_privacy_release_decision_status`). |
| **`0084_completion_roles_rls_constraints.sql`** | Full role segregation & immutability | Creates `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`; **revokes ALL access on `metric_snapshot`, `disclosure_ledger`, `identity_map` from `abate_app`**; forces RLS on `inbox_event`, `metric_definition`, `feature_flag`, `outcome_evaluation`, `ai_change_profile`, `ai_workdesign_assessment`, `evidence_item`; creates `tenant_sector_setting`; expands `connection.state` to include `SUSPENDED`/`RESUMED`/`DISCONNECTED`; installs **`audit_event_immutable`** and **`metric_definition_immutable_guard`** triggers. |
| **`0085_dead_letter_replay.sql`** | Governed DLQ replay | Adds `replayed_at`, `replayed_by`, `replay_reason` to `dead_letter_event` with column-specific `UPDATE` grant to `abate_worker`. |
| **`0086_open_sector_key.sql`** | Open sector registry | Replaces 3-value sector CHECK on `tenant_sector_setting` with regex `^[A-Z][A-Z0-9_]{1,31}$`. |
| **`0087_async_jobs_and_role_policies.sql`** | Async jobs & Plane B reads | Creates `async_job` (`FORCE RLS`); grants `abate_performance` read-only RLS policies on Plane A tables; creates `ops_active_tenants` view; adds `metric_snapshot.is_stale`. |
| **`0088_ops_views_and_worker_inbox.sql`** | Ops views & ordering | Creates `ops_connector_health` view; adds `ai_kill_switch.reason`; creates `worker_consumer_version` for out-of-order aggregate detection. |
| **`0089_outbox_prune_policy.sql`** | Safe outbox pruning | Grants `DELETE` on `outbox_event` to `abate_worker`/`abate_ops` constrained by RLS to `state = 'PUBLISHED' AND published_at IS NOT NULL`. |
| **`0090_migrator_metric_definition_policy.sql`** | Migrator RLS policy | Grants `abate_migrator` RLS management on `metric_definition`. |
| **`0091_ops_views_security_invoker.sql`** | `security_invoker` views | Sets `WITH (security_invoker = true)` on `ops_active_tenants` & `ops_connector_health` (PG 15+), replacing migrator bypasses with narrow column-level `SELECT` grants (`ADR-006`). |
| **`0092_super_admin_platform_ops.sql`** | Platform audit & state | Adds `tenant.state` (`ACTIVE`/`SUSPENDED`); creates append-only `platform_audit_event` with **`platform_audit_event_immutable`** trigger. |
| **`0093_worker_tenant_state_grant.sql`** | Worker view parity | Grants `SELECT(state)` on `tenant` to `abate_worker` for `ops_active_tenants` under `security_invoker`. |
| **`0094_platform_admin_role_and_governance.sql`** | Dedicated Super Admin role (`ADR-007`) | Creates `abate_platform_admin`; de-escalates `abate_ops`; adds optimistic `version` columns across governance tables + `principal.active` + `ai_kill_switch.expires_at` + `platform_audit_event.{request_id, approver, step_up_verified}`; creates **`platform_user`**, **`admin_approval_request`** (`chk_four_eyes_distinct_approver`), **`tenant_ai_quota_config`**, **`tenant_entitlement`**, and **`tenant_invitation`** (strictly `abate_app`-only). |
| **`0095_auth_sessions_invites_demo_intake.sql`** | Auth lifecycle & onboarding | Expands `tenant.state` to `('PROVISIONED','INVITED','ACTIVE','SUSPENDED','OFFBOARDING')`; adds `tenant_invitation.token_hash`; creates **`demo_request`** (enforces `consent_given=true` & `no_employee_data_confirmed=true`), **`platform_tenant_invite`**, **`auth_session`** (idle/absolute timeouts + admin revoke-only grants), and **`admin_session`**. |

---

## Section 7: Complete API Documentation

Abate exposes **174 OpenAPI-documented paths** under `/api/v2/*` (plus health, discovery, Prometheus `/metrics`, and `/auth/logout`), fully synchronized with `frontend/src/api/client.ts` (149 call sites) and verified by `npm --prefix backend run generate:openapi -- --check`. Interactive Swagger UI is available at **`http://localhost:5000/docs`** (raw JSON at **`http://localhost:5000/api/v2/contracts/openapi.json`**).

### Standard Error Envelope (All Non-2xx Responses)
Every error response conforms to `backend/src/platform/errors.ts` (never echoing raw stack traces or rejected field values):
```json
{
  "code": "VALIDATION | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | RATE_LIMITED | UNAVAILABLE",
  "message": "Plain-language safe explanation.",
  "requestId": "req-uuid-for-support-correlation",
  "fields": ["optional_failing_field_names"]
}
```
Headers on all `/api/*` responses: `X-Request-Id`, `Cache-Control: no-store`, `Pragma: no-cache`, `X-Robots-Tag: noindex, nofollow`.

---

### 7.1 Authentication, Sessions & Onboarding (`routes/auth.ts`)

| Endpoint | Method | Auth / RBAC | Purpose & Backend Service / Tables |
|---|---|---|---|
| `/api/v2/auth/oidc/config` | `GET` | Public | Returns `devTokenEnabled`, OIDC endpoints, MFA policy (`routes/auth.ts`). |
| `/api/v2/auth/token` | `POST` | Public *(dev/test only; 404 in staging/prod)* | Issues local HS256 dev JWT (`createDevToken`). |
| `/api/v2/auth/oidc/exchange` | `POST` | Public (OIDC PKCE code or RS256/ES256 JWT + MFA) | Exchanges OIDC login for `abate_session` + `abate_csrf` cookies (`platform/oidc.ts`, `auth_session`, `audit_event`). |
| `/api/v2/auth/tenants` | `GET` | `authenticate` | Lists caller's active authorized tenants (`tenant`, `principal`, `effective_membership`). |
| `/api/v2/auth/select-tenant` | `POST` | `authenticate` | Rotates `auth_session` to selected tenant (`auth_session`, `audit_event`). |
| `/api/v2/auth/invitations/accept` | `POST` | Signed invite token + email + MFA | Accepts bootstrap or tenant invite, creates membership & session (`platform_tenant_invite` / `tenant_invitation`, `principal`, `effective_membership`, `auth_session`). |
| `/api/v2/public/demo-requests` | `POST` | Public (`.strict()`) | Persists pilot demo intake (`demo_request`, sends ack via `mailer.ts`). |
| `/api/v2/auth/logout` & `/auth/logout` | `POST` | Cookie + `X-Csrf-Token` | Revokes current tenant & admin sessions, clears cookies (`auth_session`, `admin_session`). `GET /auth/logout` returns `405`. |
| `/api/v2/auth/logout-all` | `POST` | `authenticate` + `X-Csrf-Token` | Revokes all active sessions for caller across devices (`revokeAllSubjectSessions`). |
| `/api/v2/me` | `GET` | `authenticate` | Returns caller profile, active sector, server-computed `allowedNav` & `allowedActions`. |

**Postman / Swagger Example — Mint Local Dev Token (`local`/`test` only):**
```http
POST http://localhost:5000/api/v2/auth/token
Content-Type: application/json

{
  "tenantId": "00000000-0000-4000-a000-00000000000a",
  "subject": "auth0|user-tenant-a-risk-owner",
  "role": "RISK_OWNER",
  "purpose": "WORKPLACE_RISK_ASSESSMENT"
}
```
Response (`200 OK`): `{ "token": "<eyJ...>", "tenantId": "00000000-0000-4000-a000-00000000000a", "role": "RISK_OWNER", "expiresIn": 28800 }`.  
Error Responses: `404` when `ABATE_DISABLE_DEV_TOKEN=1` or in `staging`/`production`; `400 VALIDATION` on malformed fields.

---

### 7.2 Tenancy, Organizations & Sector Profile (`index.ts`)

| Endpoint | Method | Auth / RBAC | Frontend / Service / Tables |
|---|---|---|---|
| `/api/v2/tenants/current` | `GET` | `authenticate` | `App.tsx` -> `getTenant` (`tenant`). |
| `/api/v2/organizations` | `POST` | `authenticate` + `organization.create` + `Idempotency-Key` | `OrganizationsTab.tsx` -> `createOrganization` (`runCommand`: `organization`, `idempotency_record`, `audit_event`, `outbox_event`). |
| `/api/v2/organizations` | `GET` | `authenticate` | Cursor-paginated tenant org list (`organization`). |
| `/api/v2/organizations/:id` | `GET` | `authenticate` | Uniform `404` on foreign or missing ID (`organization`). |
| `/api/v2/tenant/sector-profile` | `GET` / `PUT` | `authenticate` (`PUT`: `tenant.sector_profile.set` + `Idempotency-Key`) | `SectorPackSelector.tsx` -> `resolveTenantSectorProfile` / `setTenantSectorSetting` (`tenant_sector_setting`). `PREVIEW` packs rejected with `403`. |
| `/api/v2/audit-events` | `GET` | `authenticate` + `tenant.audit.read` | `AuditTab.tsx` -> `audit_event` (RLS-scoped). |
| `/api/v2/outbox/drain` | `POST` | `authenticate` + `outbox.drain` | `OutboxTab.tsx` -> `drainOnce()` (`outbox_event`, `inbox_event`). |

**Example — Idempotent Organization Creation:**
```http
POST http://localhost:5000/api/v2/organizations
Authorization: Bearer <TOKEN>
Idempotency-Key: org-demo-001
Content-Type: application/json

{ "name": "Dispute Resolution Group" }
```
Response (`201 Created` on first call; `200 OK` cached replay on identical retry; `409 CONFLICT` if body changes with same key; `400 VALIDATION` if missing `Idempotency-Key` or containing unknown keys like `keystroke_tracker_payload`).

---

### 7.3 Ingestion & Work-State Ledger (`routes/ingest.ts`)

| Endpoint | Method | Auth / RBAC | Frontend / Service / Tables |
|---|---|---|---|
| `/api/v2/source-contracts` | `GET` | `connection.read` | `IngestionTab.tsx` -> `source_contract`. |
| `/api/v2/connections` | `GET` / `POST` | `connection.read` / `connection.admin` + `Idempotency-Key` | `IngestionTab.tsx` -> `connections.ts` (`connection`, `source_contract`). |
| `/api/v2/connections/:id/{pause,suspend,resume,disconnect,revoke}` | `POST` | `connection.admin` (+ optional `If-Match`) | `IngestionTab.tsx`, `TenantAdminTab.tsx` -> `setConnectionState` (`connection`, `audit_event`, `outbox_event`). |
| `/api/v2/connectors/zoikotime/batches` | `POST` | `ingest.batch` (+ optional HMAC webhook) | `IngestionTab.tsx` -> `ingestBatch` (`ingest_receipt`, `work_fact_revision`, `watermark`, `deletion_tombstone`, `identity_map` via `abate_identity`). |
| `/api/v2/connectors/calendar-cadence/batches` | `POST` | `ingest.batch` | `ingestBatch` (`CalendarCadenceBatchV1`). |
| `/api/v2/receipts` | `GET` | `receipt.read` | `IngestionTab.tsx` -> `ingest_receipt`. |
| `/api/v2/work-facts` | `GET` | `work_fact.read` | `IngestionTab.tsx` -> `work_fact_revision`. |

**Example — Submit ZoikoTime Batch:**
```http
POST http://localhost:5000/api/v2/connectors/zoikotime/batches
Authorization: Bearer <TOKEN>
Content-Type: application/json

{
  "connectionId": "00000000-0000-4000-a004-000000000001",
  "batchId": "batch-demo-001",
  "items": [
    {
      "recordId": "rec-001",
      "revision": 1,
      "subjectRef": "emp-analyst-049",
      "startUtc": "2026-03-03T18:00:00.000Z",
      "endUtc": "2026-03-03T20:00:00.000Z",
      "workTz": "Europe/London",
      "kind": "WORK"
    }
  ]
}
```
Response (`200 OK`): `{ "id": "<uuid>", "batch_id": "batch-demo-001", "accepted": 1, "duplicate": 0, "rejected": 0, "conflicted": 0, "staleSnapshotsMarked": 0 }`.  
Error Responses: `400 VALIDATION` on unallowlisted fields (`screenshotUrl`, `sickReason`); `403`/`409` if connection is `PAUSED`/`SUSPENDED`/`DISCONNECTED`.

---

### 7.4 Measurement & Privacy Release (`index.ts`)

| Endpoint | Method | Auth / RBAC | Frontend / Service / Tables |
|---|---|---|---|
| `/api/v2/metrics/definitions` | `GET` | `authenticate` | `CohortAnalyticsTab.tsx` -> `metric_definition`. |
| `/api/v2/releases/query` | `POST` | `authenticate` | `CohortAnalyticsTab.tsx` -> `compileRelease` (`abate_protected_compute` + `abate_release_compiler`: `metric_snapshot`, `privacy_decision`, `privacy_release`, `released_artifact`, `disclosure_ledger`). |
| `/api/v2/releases/:id` | `GET` | `authenticate` | `getRelease(actor, id, "A")` (`released_artifact`, Plane A only). |
| `/api/v2/releases/:id/export.csv` | `GET` | `authenticate` | CSV export of `RELEASED` Plane A artifact (`X-Robots-Tag: noindex, nofollow`). |
| `/api/v2/metrics/:id/recalculate` | `POST` | `metric.recalculate` | Marks active releases `SUPERSEDED`, writes `async_job` (`202`). |

**Example — Compile Privacy-Safe Cohort Release:**
```http
POST http://localhost:5000/api/v2/releases/query
Authorization: Bearer <TOKEN>
Content-Type: application/json

{
  "metricId": "BOUNDARY_INTRUSION_SHARE",
  "metricVersion": 1,
  "cohortRef": "org:00000000-0000-4000-a001-000000000001",
  "periodStart": "2026-03-02T00:00:00.000Z",
  "periodEnd": "2026-03-30T00:00:00.000Z",
  "releaseClass": "CLASS_B"
}
```
Response when approved (`200 OK`): `{ "status": "RELEASED", "releaseId": "<uuid>", "plane": "A", "metricId": "BOUNDARY_INTRUSION_SHARE", "version": 1, "value": 25, "unit": "percent", "quality": "VALID", "freshness": "FRESH", "interpretation": "...", "limits": "..." }` (zero `contributor_count`).  
Response when suppressed (`200 OK` uniform): `{ "status": "UNAVAILABLE", "code": "NOT_AVAILABLE" }`.

---

### 7.5 Risk Assurance: Hazards, Controls & Verification (`routes/control.ts`)

| Endpoint | Method | Auth / RBAC / Headers | Frontend / Service / Tables |
|---|---|---|---|
| `/api/v2/hazards` | `POST` / `GET` | `hazard.create` / `authenticate` | `HazardWorkspaceCard.tsx` -> `hazard`. |
| `/api/v2/hazards/:id` | `GET` | `authenticate` | `HazardControlTab.tsx` -> `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation`, `released_artifact`. |
| `/api/v2/hazards/:id/causes` | `POST` | `hazard.manage` | `HazardCausesCard.tsx` -> `runCommand` (`cause`, `audit_event`, `outbox_event`). |
| `/api/v2/hazards/:id/causes/:causeId/review` | `POST` | `hazard.manage` | `HazardCausesCard.tsx` -> `runCommand` (`cause` status `REVIEWED_ACCEPTED`/`REVIEWED_REJECTED`). |
| `/api/v2/controls` | `POST` / `GET` | `control.create` / `authenticate` | `HazardCausesCard.tsx` -> `intervention` (requires accepted cause). |
| `/api/v2/controls/:id` | `GET` / `PATCH` | `PATCH`: `control.create` + **`If-Match`** | `HazardControlLifecycleCard.tsx` -> `materialHash`; material changes bump `version` & reset `APPROVAL_REQUIRED`. |
| `/api/v2/controls/:id/approve` | `POST` | `control.approve` (`RISK_OWNER`/`APPROVER`) + **`If-Match`** + `Idempotency-Key` | `ApproveButton.tsx`, `HazardControlLifecycleCard.tsx` -> `runCommand`, `requireSeparationOfDuties`, `resolvePolicy`, `recordDecisionEnvelope`, `approval`, `intervention`. |
| `/api/v2/controls/:id/start` | `POST` | `control.implement` (+ optional `If-Match`) | `HazardControlLifecycleCard.tsx` -> `assertApproverAuthorityValid`, `intervention` -> `IMPLEMENTING`. |
| `/api/v2/controls/:id/implementation` | `POST` | `control.implement` | `assertApproverAuthorityValid`, `implementation_receipt`, `intervention` -> `IMPLEMENTED`. |
| `/api/v2/controls/:id/verification/pin` | `POST` | `control.verify` | `evaluation` plan pinned, `intervention` -> `VERIFYING`. |
| `/api/v2/controls/:id/verification/conclude` | `POST` | `control.verify` | `HazardVerificationCard.tsx` -> `evaluateSuggestion`, `evaluation`, `intervention` -> `CLOSED`. |
| `/api/v2/controls/:id/reopen` | `POST` | `control.verify` (+ optional `If-Match`) | `HazardControlLifecycleCard.tsx` -> `intervention` (`CLOSED` -> `REOPENED`). |
| `/api/v2/hazards/:id/disposition` | `POST` | `hazard.disposition` (+ optional `If-Match`) | `HazardControlTab.tsx` -> `hazard.disposition`. |
| `/api/v2/hazards/:id/evidence-package` | `POST` | `evidence.export` | `HazardEvidenceExportCard.tsx` -> `exportEvidencePackage`. |

---

### 7.6 Governance, Retention, Legal Holds, Evidence & Rights (`routes/lifecycle.ts`)
- `GET /api/v2/jurisdiction/coverage`, `GET /api/v2/jurisdiction/pack-versions` (`jurisdiction.read`)
- `GET /api/v2/retention`, `GET /api/v2/retention/preview` (`retention.read`)
- `POST /api/v2/retention/classes`, `POST /api/v2/retention/runs` (`retention.class.set` / `retention.run` + `Idempotency-Key`)
- `POST /api/v2/legal-holds` (alias `/api/v2/lifecycle/holds`), `POST /api/v2/legal-holds/:id/release` (`legal_hold.place` / `legal_hold.release` + `Idempotency-Key`) — accepts `{ dataCategory, caseRef, reason, authority?, reviewDate?, scopeConnectionId? }`
- `GET /api/v2/entitlements`, `GET /api/v2/policy/resolution?feature=...` (`entitlements.read` / `policy.read`)
- `GET/POST /api/v2/evidence-packages` (`POST`: `evidence.export`), `GET /api/v2/evidence-packages/:id`, `GET` & `POST /api/v2/evidence-packages/:id/verify` (`evidence_package.read`)
- `GET /api/v2/corrections`, `POST /api/v2/corrections/ingest`, `POST /api/v2/corrections/:id/acknowledge` (`correction.record` / `correction.acknowledge` + `Idempotency-Key`)
- `POST /api/v2/lifecycle/rights-requests` (`rights_request.erase` + `Idempotency-Key`)

### 7.7 Bounded AI & Safe Actions (`routes/ai-actions.ts`)
- `POST /api/v2/ai/explain-release`, `POST /api/v2/ai/draft-cause`, `POST /api/v2/ai/draft-control` (`ai.run.execute`; atomic `runCommand` audit + `ai.run.completed` outbox event; `429` budget exhausted, `503` kill switch active)
- `POST /api/v2/ai/runs/:id/accept`, `POST /api/v2/ai/runs/:id/discard` (`ai.run.accept`; writes `decision_envelope` on accept)
- `GET /api/v2/ai/runs`, `GET /api/v2/ai/quota`, `GET /api/v2/ai/kill-switches` (`ai.run.read` / `ai.kill_switch.read`)
- `POST /api/v2/actions/proposals` (`action.propose`), `POST /api/v2/actions/:id/dispatch` (`action.dispatch` + `X-Action-Grant`), `GET /api/v2/actions` (`action.read`), `POST /api/v2/actions/:id/reconcile` (`action.dispatch`)

### 7.8 Plane B Outcomes, AI-Change & Sector Work (`routes/planes.ts`, `routes/sector-work.ts`)
- `GET/POST /api/v2/flags` (`POST`: `flags.manage`)
- `GET/POST /api/v2/outcomes/definitions`, `POST /api/v2/outcomes/definitions/:id/approve`, `GET/POST /api/v2/outcomes/evaluations` (`outcomes.manage`; `abate_performance`), `GET /api/v2/outcomes/releases/:id` (Plane B only)
- `GET/POST /api/v2/ai-changes`, `GET /api/v2/ai-changes/:id`, `POST /api/v2/ai-changes/:id/advance` (`ai_change.manage` + `If-Match`), `POST /api/v2/ai-changes/:id/suggest-hazards` (`ai_change.manage`, draft-only)
- `GET /api/v2/sector/work-items`, `GET /api/v2/sector/rules`, `POST /api/v2/sector/work-items/{map,fatigue-check}` (plus `/api/v2/sector/legal/matters*` aliases when `LEGAL` pack is active)

### 7.9 Tenant Admin, Super Admin & Ops/Support (`routes/tenant-admin.ts`, `routes/admin.ts`, `routes/ops.ts`)
- **Tenant Admin (15 endpoints under `/api/v2/tenant-admin/*`):** `users`, `users/:id/{deactivate,reactivate,revoke-sessions}`, `memberships`, `memberships/:id/end`, `invitations`, `invitations/:id/{revoke,resend}`, `organizations/:orgId`, `audit`, `rights-requests`, `usage`.
- **Super Admin (35 endpoints under `/api/v2/admin/*` + `/api/v2/auth/super-admin-token`):** `session/{oidc/exchange,step-up,logout}`, `me`, `overview`, `tenants`, `tenants/:id/{bootstrap-invite,bootstrap-invites,state,offboard-request,sector-pack,principals,memberships,ai-quota}`, `demo-requests`, `platform-users`, `approvals`, `approvals/:id/{approve,reject}`, `governance`, `feature-flags`, `entitlements`, `kill-switches`, `operations`, `audit`, `audit/export`.
- **Ops & Support (14 endpoints under `/api/v2/ops/*` + `/api/v2/support/diagnostic-receipts` + `/api/v2/jobs/:id` + `/api/v2/release/dossier`):** `slo`, `requests/:id`, `errors`, `diagnostic-receipts/verify`, `alerts`, `ai-quota`, `kill-switches`, `release-readiness`, `connectors`, `jobs`, `dead-letters/:id/replay`.

---

## Section 8: Security and Privacy

### 8.1 Defense-in-Depth Architecture
1. **Authentication & Transport:** Asymmetric OIDC (`RS256/384/512`, `ES256/384/512`, `PS256/384/512`) + PKCE S256 (`platform/oidc.ts`); dev HS256 tokens return `404` outside `local`/`test`; `HttpOnly` `abate_session` (`SameSite=Lax`) & `abate_admin_session` (`SameSite=Strict`, `900s` TTL) + CSRF tokens + server-side `auth_session`/`admin_session` revocation & idle/absolute timeout enforcement; mandatory MFA for admins, invites, and Super Admin; `auth_time` step-up (`<= 300s`) and optional `ADMIN_IP_ALLOWLIST`.
2. **Tenant Isolation & Row-Level Security:** Every tenant transaction executes transaction-local `set_config('app.tenant_id', $1, true)` (`backend/src/platform/db/with-tenant.ts`); static linter `lint-boundaries.ts` forbids session-wide `SET app.tenant_id`; all 10 PostgreSQL roles are `NOSUPERUSER NOBYPASSRLS`; `FORCE ROW LEVEL SECURITY` is enabled on all tenant tables (`docs/db-audit.sql` 15 queries verified in CI).
3. **Identity Protection & Pseudonymization:** `pseudonymize(tenantId, subjectRef)` (`backend/src/domains/work/pseudonym.ts`) derives tenant-salted HMAC-SHA256 hashes using dedicated `PSEUDONYM_SECRET` (distinct from `AUTH_SECRET` in staging/prod). Plaintext `source_subject_ref` mappings live exclusively in `identity_map` readable only by `abate_identity` (revoked from `abate_app` and `abate_worker`).
4. **Audit Logging & Evidence Traceability:** `audit_event` and `platform_audit_event` are protected by PostgreSQL triggers (`audit_event_immutable`, `platform_audit_event_immutable`) and revoked `UPDATE`/`DELETE` grants. Evidence bundles store canonical JSON SHA-256 item digests, binary Merkle roots & leaf proofs, and manifest hashes, independently verifiable via `AuditVerifierTab.tsx` or `backend/tools/verify-evidence.ts`.
5. **Privacy Release Gate:** Serialized per tenant via `pg_advisory_xact_lock`, enforcing `n >= 10` (`FLOOR`), `>= 28 days` for Class B/C (`WINDOW`), parent/child residual `>= 5` (`RESIDUAL`), overlap symmetric difference `>= 5` (`OVERLAP`), omitting `contributor_count` from `released_artifact`, and emitting identical `{ status: "UNAVAILABLE", code: "NOT_AVAILABLE" }` on every suppression.
6. **AI Execution Boundaries:** Reads only released artifacts; enforces `allowedInputs` & `maxInputTokens`; validates every output through 6 deterministic gates (`REGION_PROVIDER`, `SCHEMA`, `PROHIBITED_INFERENCE`, `CITATION`, `NUMERIC_FIDELITY`, `CONTROL_ELIGIBILITY`); enforces atomic monthly budget locks (`429`) and multi-scope kill switches (`503`); SSRF guard (`platform/ssrf.ts`) blocks private/metadata IP ranges on remote JWKS & HTTP model providers.

### 8.2 Constitutional Guardrails — Code-Level Proof Matrix

| Constitutional Guardrail | Exact Code Enforcement | Automated Verification |
|---|---|---|
| **1. No individual employee scoring** | `PROHIBITED_PURPOSES` (`INDIVIDUAL_SCORING`, `INDIVIDUAL_EVALUATION`, `PERFORMANCE_RANKING`) rejected in `domains/tenant/auth.ts`; `released_artifact` omits `contributor_count` and individual rows (`0030_metrics.sql`); `compile-release.ts` enforces `n >= 10`; `validate.ts` rejects `PROHIBITED_INFERENCE` patterns (`individual scores`, `rank`, `employability`, `employees`, below-floor counts). | `test-privacy`, `test-ai`, `test-boundaries`, `lint:wording` |
| **2. No keystroke mining or employee surveillance** | Strict `.strict()` Zod schemas (`CreateOrganizationBody`, `ZoikoTimeBatchV1`, `CalendarCadenceBatchV1`, `SemanticQueryV1`, sector mappers) drop unallowlisted fields (`screenshotUrl`, `sickReason`, `windowTitle`, `keystroke_tracker_payload`) with 0 DB or log persistence; `errors.ts` never echoes field values; `telemetry.ts` scrubs secrets/PII. | `test-minimization`, `test-ingest`, `test-sector-work`, `test-boundaries` |
| **3. No unsupported AI decisions** | `ai_run` writes strictly `PROPOSED` drafts (`domains/ai/run.ts`); `validateOutput()` blocks fabricated citations, ungrounded numbers, and unapproved control IDs (`validate.ts`); human acceptance required via `POST /api/v2/ai/runs/:id/accept`, binding a `decision_envelope` (`accept.ts`). | `test-ai`, `test-ai-evals`, `test-properties` |
| **4. No AI decision, threat detection, compliance assertion, or containment action without attributable tenant-scoped evidence** | Hazards require a `RELEASED` Plane A artifact (`routes/control.ts`); controls require an accepted cause; approvals bind `(version, material_hash, decision_envelope)` and fail closed if policy packs are expired/restricted; external actions require a valid `approval` + 120s signed grant + `fencing_token` (`domains/actions/dispatch.ts`); AI proposals require retrieved released citations. | `test-control`, `test-ai`, `test-retention`, `challenge` |
| **5. `STALE` must NEVER be interpreted as zero work or reduced risk** | `deriveConnectionHealth()` (`domains/ingest/freshness.ts`) marks lag `> 3x cadence` as `STALE`; `IngestionTab.tsx` renders *"We have not received data since [time]. Results that depend on it are marked out of date, not improved."* Late corrections mark `metric_snapshot.is_stale = true` and `privacy_release.status = 'STALE'`; `CohortResult.tsx` / `CorrectionBanner.tsx` render explicit out-of-date warnings. | `test-ingest`, `test-retention`, `test-boundaries`, `sim-30d` |
| **6. Strict Plane A (Risk Assurance) vs Plane B (Work-Design Outcomes) separation** | Separate DB pool `abate_performance` (`write_plane='B'`) with read-only `SELECT` on Plane A tables; PostgreSQL triggers `hazard_plane_guard`, `intervention_plane_guard`, `evaluation_plane_guard` (`0070`) block any Plane B mutation to Plane A; `lint-boundaries.ts` blocks `domains/performance` from importing `domains/control`; `OUTCOME_ANALYST` vs `RISK_REVIEWER` RBAC split; `evaluations.ts` rejects hazard-mitigation claims; `assessment.ts` blocks `CLOSED` while any Plane A hazard/control is open; `PlaneBadge` + `PermittedClaims` + standing rule displayed in `OutcomesAiChangeTab.tsx`. | `test-planes`, `test-pg-parity`, `lint:boundaries`, `test-properties` |

---

## Section 9: Phase-by-Phase Implementation

Verified directly against the codebase, migrations, automated test suites, and `check:gates` as of `2026-12-08`:

| Phase | Objective & Business Requirement | Verified Implementation (Backend / DB / Frontend / APIs) | Verification Suites | Completion Status & Remaining Work |
|---|---|---|---|---|
| **Phase 0 — Foundation** | Reproducible repo, pinned runtime/containers, strict config fail-closed, 10-state UI, static boundary/wording linters | `.nvmrc`, `engines`, `docker-compose.yml`, pinned Dockerfiles, `platform/{config,errors,canonical,command,pagination,rate-limit,ssrf}.ts`, `StateView.tsx` (all 10 states incl. `cancelled`), `lint:wording`, `lint:boundaries`, `lint:sector-neutrality`, `generate:openapi` | `test-fast`, `lint:*`, `generate:openapi --check`, `components.test.tsx`, CI `verify` | **COMPLETED (Code & CI).** Gate G1 PASS. |
| **Phase 1 — Tenancy, Identity & Outbox** | Hard multi-tenant RLS, OIDC/session lifecycle, RBAC, atomic `runCommand` idempotency/audit/outbox, durable worker + DLQ | Migrations `0001`, `0010`, `0011`, `0062`, `0080`, `0081`, `0082`, `0084`, `0085`, `0088`, `0089`, `0094`, `0095`; `routes/auth.ts`, `routes/tenant-admin.ts`, `routes/admin.ts`, `platform/{oidc,session-store,command}.ts`, `worker/{daemon,outbox-publisher}.ts`; `LoginScreen`, `AcceptInviteScreen`, `TenantSelectScreen`, `DemoRequestScreen`, `AccessDeniedScreen`, `OrganizationsTab`, `TenantAdminTab`, `SuperAdminConsole`, `OutboxTab`, `IsolationTab`, `AuditTab` | `test-boundaries`, `test-pg-parity`, `test-worker`, `test-super-admin`, `test-admin-matrix`, `test-auth-lifecycle`, `test-pilot`, `e2e/auth-lifecycle.spec.ts`, `e2e/pilot-oidc.spec.ts`, `e2e/tenant-admin.spec.ts`, `e2e/login-and-super-admin.spec.ts` | **COMPLETED (Code & CI).** Gates G2 & G6 PASS. Pending: Staging KMS/IdP config & `ADR-007` Security Owner sign-off (`G7`/`G9`). |
| **Phase 2 — Ingestion & Work Ledger** | Minimization at boundary, connector contracts, HMAC pseudonymization, isolated `identity_map`, freshness (`STALE != zero`), append-only revisions | Migrations `0020`, `0081`, `0084`; `routes/ingest.ts`, `domains/ingest/*`, `domains/work/*`, `contracts/sources/{zoikotime,calendar-cadence}.v1.ts`; `IngestionTab.tsx` (with `STALE` notice, decoy lab, lifecycle controls) | `test-ingest`, `test-minimization`, `test-completion`, `e2e/ingestion-and-minimization.spec.ts` | **COMPLETED (Code & CI).** |
| **Phase 3 — Measurement & Privacy Release** | Deterministic interval measurement (DST/IANA `work_tz`), `abate_protected_compute` & `abate_release_compiler`, `n>=10` floor, `28d` window, overlap/residual checks, single read path | Migrations `0030`, `0082`, `0083`, `0084`, `0087`; `domains/measure/*`, `domains/privacy/*`, `/api/v2/releases/*`, `/api/v2/metrics/*`; `CohortAnalyticsTab.tsx`, `CohortResult.tsx` | `test-privacy`, `test-boundaries`, `test-properties`, `e2e/privacy-and-hazards.spec.ts` | **COMPLETED (Code & CI).** Pending: Privacy Owner written sign-off on deterministic suppression vs calibrated noise (**G3 / G-03**). |
| **Phase 4 — Hazard, Control & Verification (BE-007)** | End-to-end Plane A risk loop, version-bound approvals, dynamic policy gates, fail-closed approver recheck, transfer-of-risk guard, honest `INCONCLUSIVE` handling | Migration `0040`; `routes/control.ts` (17 endpoints incl. `/start` & `/reopen`), `domains/control/*`; `HazardControlTab.tsx`, `hazards/*` (6 cards), `ApproveButton.tsx` | `test-control`, `test-boundaries`, `test-properties`, `sim-30d`, `e2e/all-tabs-buttons.spec.ts` | **COMPLETED (Code & CI).** Pending: `BE-007` spec reconciliation sign-off (`G-04`). |
| **Phase 5 — Governance, Evidence & Lifecycle** | Effective-dated policy packs, dual-gate entitlements, retention schedules, legal holds (with authority & review date), verified tombstones, GDPR Art 17, late corrections, offline Merkle verifier | Migrations `0050`, `0051`, `0061`, `0063`, `0064`, `0086`, `0094`; `routes/lifecycle.ts`, `domains/lifecycle/*`, `tools/verify-evidence.ts`; `RetentionTab.tsx`, `AuditVerifierTab.tsx`, `CorrectionBanner.tsx`, `SectorPackTab.tsx`, `SectorPackSelector.tsx` | `test-retention`, `test-sector-registry`, `test-sector-work`, `test-sector-rules`, `test-hold-reference`, `test-legal`, `verify-evidence`, `e2e/retention-and-ops.spec.ts`, `e2e/audit-verifier.spec.ts` | **COMPLETED (Code & CI).** Pending: Legal retention durations (`G-07`), sector scope ADR (`G5 / G-06`), jurisdiction pack legal reviews (`G-29`). |
| **Phase 6 — Bounded AI & Actions** | Draft-only AI from released artifacts, 6 deterministic validators, monthly budgets, independent kill switches, signed action grants, fencing tokens & `UNKNOWN_OUTCOME` reconciliation | Migrations `0060`, `0061`, `0088`, `0094`; `routes/ai-actions.ts`, `domains/ai/*`, `domains/actions/*`; `BoundedAiTab.tsx`, `AiPanel.tsx` | `test-ai`, `test-ai-evals`, `test-boundaries`, `drill-kill-switches` | **COMPLETED (Code & CI).** Pending: Production model provider contract/region approval (`G-30`). |
| **Phase 7 — Work-Design Outcomes & AI-Change** | Strict Plane B isolation (`abate_performance`), feature flags, prohibited causal claim filter, 8-stage AI-change workflow, side-by-side co-display guard | Migrations `0070`, `0082`, `0084`, `0087`; `routes/planes.ts`, `domains/performance/*`, `domains/aichange/*`; `OutcomesAiChangeTab.tsx`, `PlaneBadge.tsx`, `PermittedClaims.tsx` | `test-planes`, `test-pg-parity`, `test-boundaries`, `test-properties` | **COMPLETED (Code & CI).** |
| **Phase 8 / B8 — Hardening, Ops, Recovery & Release Gate** | Zero-impersonation support, SLOs, Prometheus `/metrics`, 12 alert rules, restore/PITR anti-resurrection, key rotation, 5-kill-switch drill, SBOM, Trivy scan, Release Evidence Dossier | Migrations `0087`–`0095`; `routes/ops.ts`, `domains/support/*`, `platform/{slo,telemetry,monitoring,object-store}.ts`, `ops/*`, `infra/*`, `tools/{build-dossier,sign-dossier,check-completion-gates,measure-restore,reconcile-after-restore,drill-kill-switches,run-independent-challenge}.ts`; `OperationsTab.tsx` | `build-dossier` (15/15 suites, 6/6 challenge `P0=0`, 5/5 kill-switch, 9/9 `sim-30d`, RTO 1ms / RPO 0m), `check:gates` (`4/10 PASS, 0/10 FAIL`) | **COMPLETED (Engineering Code).** Pending: Fixed staging host run (`infra/run-staging-evidence.sh`, **G7**), external non-builder challenge (**G8**), named human sign-offs (**G9**) & `sign-dossier` (**G10**). |
| **URL Path Architecture (`ZAB-WEB-URL-001 v1.0`)** | 81 public/consultation URLs + 14 dynamic patterns, `/app/*` routes, real 404 exclusions (`/pricing`, `/cookie-settings`, `/vault*`), canonicals, OG/JSON-LD, `robots.txt`/`sitemap.xml`/`security.txt`/`favicon.ico` | `frontend/src/routing/urlArchitecture.ts`, `PublicSitePage.tsx`, `NotFoundScreen.tsx`, `CookieConsentModal.tsx`, `frontend/nginx.conf`, `frontend/public/{robots.txt,sitemap.xml,favicon.ico}`, `backend/src/index.ts` (`/robots.txt`, `/sitemap.xml`, `/.well-known/security.txt`, `/platform/overview`, `X-Robots-Tag`) | `frontend/tests/url-architecture.test.tsx`, `tests/e2e/url-architecture.spec.ts` | **COMPLETED (Code & CI).** |

---

## Section 10: Complete Demo Preparation

### 10.1 Prerequisites & Required Software
- **Node.js:** `>= 20.0.0` (Node `22` LTS pinned in `.nvmrc` and Dockerfiles).
- **npm:** Included with Node 20/22.
- **Docker Desktop** (optional for quick in-memory local demo; **required** for full PostgreSQL 16.2 + MinIO S3 demo).
- **Git:** For cloning/branching.

### 10.2 Key Environment Variables (`backend/src/platform/config.ts` & `backend/.env.example`)

| Variable | Local Dev Default | Staging / Production Requirement |
|---|---|---|
| `APP_ENV` | `local` | Must be `staging` or `production` (required if `NODE_ENV=production`) |
| `PORT` / `CLIENT_URL` | `5000` / `http://localhost:5173` | `CLIENT_URL` must be `https://...` in `production` |
| `ABATE_REQUIRE_PG` | `0` (allows `memDb` fallback) | Forced `1` in `staging`/`production` |
| `DATABASE_URL_{MIGRATOR,APP,WORKER,IDENTITY,PROTECTED_COMPUTE,RELEASE_COMPILER,PERFORMANCE,OPS,PLATFORM_ADMIN}` | `postgres://abate_<role>:<role>_pw@localhost:5432/abate` | Distinct non-default passwords & roles; loaded via `ABATE_SECRETS_FILE` or `ABATE_SECRETS_DIR` |
| `OBJECT_STORE_MODE` / `ENDPOINT` / `BUCKET` | `memory` / `http://localhost:9000` / `abate-artifacts` | Must be `s3` with non-default keys (`>=32` char secret) & optional `OBJECT_STORE_SSE` / `KMS` |
| `AUTH_SECRET`, `PSEUDONYM_SECRET`, `SUPPORT_AUTH_SECRET`, `ACTION_GRANT_SECRET` | Dev fallbacks in `config.ts` | All 4 must be distinct, non-default, `>= 32` chars |
| `ABATE_DISABLE_DEV_TOKEN` | `false` (`local`/`test`) | Automatically `true` in `staging`/`production` |
| `OIDC_JWKS_URI` / `OIDC_JWKS_JSON` / `OIDC_PUBLIC_KEY_PEM` | `""` | At least one mandatory in `staging`/`production` |
| `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_END_SESSION_ENDPOINT`, `OIDC_CLIENT_ID` | `""` | Configured from enterprise IdP (Auth0 / Entra ID / Okta) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | `""` (dev skips real SMTP unless configured) | Production SMTP relay for invitations & demo acknowledgements |

### 10.3 Option A — Quick Local Demo (Zero Docker Needed, In-Memory Parity Mode)
```bash
# 1. Install dependencies
npm --prefix backend ci
npm --prefix frontend ci

# 2. Start Backend (Terminal 1 — auto-seeds ABATE-GOLDEN-01 in memory on port 5000)
npm --prefix backend run dev

# 3. Start Frontend (Terminal 2 — Vite dev server on port 5173 proxying /api -> :5000)
npm --prefix frontend run dev
```

### 10.4 Option B — Full Production-Parity Demo (PostgreSQL 16.2 + MinIO S3)
```bash
# 1. Start PostgreSQL 16.2 (auto-creates all 10 roles via backend/db/init/01-roles.sql) & MinIO (ports 9000/9001)
docker compose up -d postgres objectstore

# 2. Run all 32 SQL migrations (0001..0095)
$env:ABATE_REQUIRE_PG="1"
npm --prefix backend run migrate

# 3. Verify database catalog integrity (all 15 RLS/role audit checks)
npm --prefix backend run db:audit -- --require-live

# 4. Seed ABATE-GOLDEN-01 demo fixtures into PostgreSQL
npm --prefix backend run seed-demo -- --pg

# 5. Start Backend (Terminal 1), Background Worker (Terminal 2), Frontend (Terminal 3)
$env:ABATE_REQUIRE_PG="1"; npm --prefix backend run serve
$env:ABATE_REQUIRE_PG="1"; npm --prefix backend run worker
npm --prefix frontend run dev
```
*(To run the entire containerized stack including Nginx on port `5173`, run `docker compose --profile fullstack up --build -d`.)*

### 10.5 Configured Local Dev Fixtures vs. Example / Production Accounts

> **Important Distinction:** There are **no hardcoded passwords** in Abate. Production/staging environments use asymmetric OIDC/MFA exclusively (`ABATE_DISABLE_DEV_TOKEN=1`). The following identifiers are **verified local/test dev fixtures** seeded by `backend/src/fixtures/seed.ts` (`ABATE-GOLDEN-01`) when `APP_ENV=local` or `test`:

| Fixture Type | Configured Value in `backend/src/fixtures/` | Usage in Local Dev Demo |
|---|---|---|
| **Tenant A** | ID: `00000000-0000-4000-a000-00000000000a` · Name: `Apex Legal Partners (Tenant A)` · Region: `eu-west-2` · Pack: `legal-uk-sra` | Primary demo tenant (16 seeded cohort members, baseline release `00000000-0000-4000-a003-000000000001`, ZoikoTime connection `00000000-0000-4000-a004-000000000001`, approved control `00000000-0000-4000-a007-000000000003`) |
| **Tenant B** | ID: `00000000-0000-4000-b000-00000000000b` · Name: `Beacon Chambers (Tenant B)` · Region: `eu-west-2` | Cross-tenant isolation proof tenant (12 seeded members) |
| **Tenant A Default Subject** | `auth0\|user-tenant-a-risk-owner` (selectable roles in dev switcher: `RISK_OWNER`, `EMPLOYER_ADMIN`, `APPROVER`, `CONTROL_OWNER`, `REVIEWER`, `DPO`, `VIEWER`, etc.) | Used by `POST /api/v2/auth/token` in `LoginScreen` / `Navbar` |
| **Dev Support Operator** | Example operator handle `ops.oncall` (any operator string accepted by dev-only `POST /api/v2/auth/support-token`) | Operations & Support Console (`OperationsTab.tsx`) |
| **Dev Super Admin Operators** | Example handles `superadmin.1` & `superadmin.2` (any distinct operator handles via dev-only `POST /api/v2/auth/super-admin-token` — use two distinct names to demo four-eyes approval) | Platform Admin Console (`SuperAdminConsole.tsx`, includes `Switch to Admin #2` button in dev mode) |
| **Local MinIO Console** | `http://localhost:9001` — Dev-only compose credentials: `minioadmin` / `minioadmin_dev_only` | Inspect S3 bucket `abate-artifacts` (`docker-compose.yml` lines 29–30) |

### 10.6 Live Presentation Walkthrough Script (15–20 Minutes)
1. **Public Architecture & 404 Discipline (2 min):** Open `http://localhost:5173/platform`, click through `/risk-assurance`, `/trust/practice-vault-separation`, and `/sitemap`. Navigate to `/pricing` and `/vault/private` to show real HTTP 404 (`noindex`) compliance with `ZAB-WEB-URL-001`. Open `/request-demo` and submit a sample pilot demo request to get a live `PENDING` receipt.
2. **Guided 12-Step Live Demo Console (3 min):** Return to `/` -> click **Live Demo Console** in the header (or `/demo`). Click **Run All Steps** (or step manually with `N`) to walk through Health, OpenAPI contract (`174` paths), Tenant A auth, Idempotent Org creation & exact replay, Tenant B RLS isolation (`0` rows leaked), Test Evidence, and Release Dossier, inspecting live JSON and masked cURL commands in the right panel.
3. **Super Admin & Four-Eyes Governance (3 min):** Click **Super Admin** in the header (or sign in via `/login` -> Super Admin tab). Point out the banner *"Platform admin: no tenant business data is shown here."* Complete **Step-Up MFA**, review the demo request you just submitted, provision a new tenant + bootstrap invite, attempt to enable a `PREVIEW` sector pack (blocked), initiate a **Suspend** action (`202` -> Approval Queue), click **Switch to Admin #2**, and approve the four-eyes request. Export `platform_audit_event` CSV.
4. **Tenant Admin Console (2 min):** Switch role in `Navbar` to `EMPLOYER_ADMIN` -> open **Tenant Admin**. Show user directory, effective-dated memberships, issuing a single-use OIDC invite (copy `/invite/accept?token=...`), connector suspension/resumption, and prove `EMPLOYER_ADMIN` is excluded from control approval (`403` on approval).
5. **Ingestion & Surveillance Decoy Defense (2 min):** Switch back to `RISK_OWNER` -> open **Ingestion & Work Ledger**. Click **1. Send Clean Batch**, **2. Send Duplicate Replay** (0 duplicates), **3. Send Surveillance Decoy** (rejected with 0 bytes persisted), and **4. Send Revision 2** (append-only history preserved).
6. **Privacy Compiler & Reconstruction Lab (2 min):** Open **Cohort Analytics**. Run all 4 Reconstruction Lab buttons (`n=9` -> `UNAVAILABLE`, `n=10` -> `RELEASED 25%`, overlap `Δ=1<5` -> `UNAVAILABLE`, residual `4<5` -> `UNAVAILABLE`), then click **Export Release CSV**.
7. **Plane A Risk Assurance & Evidence Verifier (3 min):** Open **Hazard & Control**. Create/select a hazard -> propose & accept organizational cause -> draft control -> commit version-bound approval (`If-Match`) -> apply a Material Edit (version bumps, approval resets to `APPROVAL_REQUIRED`) -> re-approve -> **Start Implementation** -> record receipt -> pin verification -> conclude verification (show `INCONCLUSIVE` renders neutral styling + Next Evidence Action) -> export evidence package. Switch to **Evidence Verifier**, click **Issue & Verify Live Package**, click **Verify Stored Bytes**, then click **Simulate Artifact Tamper** to show instant cryptographic tamper detection.
8. **Bounded AI, Actions & Plane B Separation (2 min):** Open **Bounded AI & Actions** -> run **Prompt Injection** & **Citation Fabrication** lab tests (blocked by validators), inspect monthly quota & kill switches. Open **Outcomes & AI Change** -> enable `outcomes_plane_b`, run **Prohibited Claim Injection (`400`)** and **Premature AI Closure (`409`)**, and show side-by-side Plane A vs Plane B isolation.
9. **API Testing & Clean Logout (1 min):** Open `http://localhost:5000/docs` (Swagger UI) to show live OpenAPI testing. Click **Sign Out** in `Navbar`, press the browser **Back** button, and verify the session stays terminated at `/login`.


---

## Section 11: Complete Frontend and Backend Mapping

The table below traces every user-facing frontend screen and workspace tab to its frontend component, primary HTTP APIs, Express route file, backend domain service, PostgreSQL tables/runtime role, and expected verifiable outcome.

| Frontend Screen / Tab | Frontend Component (`frontend/src/`) | API Endpoint(s) | Backend Route File (`backend/src/routes/`) | Backend Service (`backend/src/`) | Database Table(s) / Pool | Expected Result |
|---|---|---|---|---|---|---|
| **Public Site & URL Routes** (`/platform`, `/risk-assurance`, `/sitemap`, 404s) | [`PublicSitePage.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/PublicSitePage.tsx), [`NotFoundScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/NotFoundScreen.tsx), [`urlArchitecture.ts`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/routing/urlArchitecture.ts) | `GET /platform/overview`, `GET /robots.txt`, `GET /sitemap.xml`, `GET /.well-known/security.txt`, `POST /api/v2/demo-requests` | `index.ts`, `auth.ts` | Inline SEO/meta handlers & demo intake store | `demo_request` (`abate_app` / platform pool) | Exact 81 public/consultation canonicals served; excluded routes (`/pricing`, `/vault*`) return `404` |
| **Demo Request Intake** (`/request-demo`) | [`DemoRequestScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/DemoRequestScreen.tsx) | `POST /api/v2/demo-requests` | `routes/auth.ts` | Demo request validator + optional mailer | `demo_request` (`abate_app`) | `201 Created` `PENDING` request receipt (idempotent by email+org) |
| **Sign-In & OIDC PKCE** (`/login`) | [`LoginScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/LoginScreen.tsx) | `POST /api/v2/auth/token`, `POST /api/v2/auth/oidc/callback`, `POST /api/v2/auth/support-token`, `POST /api/v2/auth/super-admin-token`, `GET /api/v2/me` | `routes/auth.ts` | `platform/oidc.ts`, `platform/session-store.ts`, `domains/tenant/auth.ts`, `domains/support/*` | `auth_session`, `admin_session`, `principal`, `effective_membership`, `platform_user` | `HttpOnly` session cookie + `CSRF` token or JWT; hydrated `MeSessionView` |
| **Invite Acceptance** (`/invite/accept`) | [`AcceptInviteScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/AcceptInviteScreen.tsx) | `POST /api/v2/auth/invites/accept` | `routes/auth.ts` | `platform/session-store.ts`, `domains/tenant/auth.ts` | `tenant_invitation`, `principal`, `effective_membership`, `auth_session` | Single-use invite bound to OIDC email hash -> `ACCEPTED` + active membership |
| **Tenant Switcher** (`/tenants`) | [`TenantSelectScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/TenantSelectScreen.tsx) | `GET /api/v2/auth/tenants`, `POST /api/v2/auth/select-tenant` | `routes/auth.ts` | `platform/session-store.ts` | `auth_session`, `tenant`, `effective_membership` | Scoped `abate_session` cookie issued exclusively for selected tenant |
| **Access Denied View** | [`AccessDeniedScreen.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/AccessDeniedScreen.tsx) | Any authenticated call returning `403` + `GET /api/v2/me` | `index.ts` / all routes | `authorize()` & `allowedNav` builder | `effective_membership` | Shows signed-in role, missing permission/purpose, and `requestId` |
| **Logout Flow** | [`Navbar.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Navbar.tsx) | `POST /api/v2/auth/logout` | `routes/auth.ts` | `revokeAuthSession()`, `revokeAdminSession()` | `auth_session`, `admin_session`, `audit_event` | Server session revoked, cookies cleared, optional IdP `endSessionUrl` returned |
| **Super Admin Console** (`/platform-admin`) | [`SuperAdminConsole.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/SuperAdmin/SuperAdminConsole.tsx) | `/api/v2/admin/tenants/*`, `/api/v2/admin/approvals/*`, `/api/v2/admin/kill-switches/*`, `/api/v2/admin/sector-packs/*`, `/api/v2/admin/demo-requests/*`, `/api/v2/admin/audit-events` | `routes/admin.ts` | `domains/support/super-admin.ts` | `tenant`, `organization`, `principal`, `effective_membership`, `feature_flag`, `tenant_entitlement`, `tenant_ai_quota_config`, `admin_approval_request`, `platform_audit_event`, `platform_user` (`abate_platform_admin`) | Zero tenant workforce/privacy data visible; sensitive mutations enforce step-up MFA + 4-eyes approval |
| **Tenant Admin Console** (`/app/admin`) | [`TenantAdminTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/TenantAdminTab.tsx) | `/api/v2/tenant-admin/users*`, `/invites*`, `/connections*`, `/sector-profile`, `/ai-quota`, `/entitlements`, `/audit-events` | `routes/tenant-admin.ts`, `index.ts` | `domains/tenant/*`, `domains/lifecycle/sector-pack.ts` | `principal`, `effective_membership`, `tenant_invitation`, `connection`, `tenant_sector_setting`, `audit_event` (`abate_app`) | Directory, invites, connectors, sector profile managed without gaining control approval power |
| **Organizations & Idempotency** (`/app/organizations`) | [`OrganizationsTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/OrganizationsTab.tsx) | `GET/POST /api/v2/organizations`, `GET /api/v2/organizations/:id` | `index.ts` | `domains/tenant/commands.ts` | `organization`, `idempotency_record`, `audit_event`, `outbox_event` (`abate_app`) | Atomic org creation + idempotent replay + `409` on key/payload collision |
| **Ingestion & Work Ledger** (`/app/ingestion`) | [`IngestionTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/IngestionTab.tsx) | `GET /api/v2/source-contracts`, `GET/POST /api/v2/connections`, `POST /api/v2/connections/:id/*`, `POST /api/v2/connectors/*/batches`, `GET /api/v2/receipts`, `GET /api/v2/work-facts` | `routes/ingest.ts` | `domains/ingest/*`, `domains/work/*` | `source_contract`, `connection`, `work_fact_revision`, `ingest_receipt`, `watermark` (`abate_app`), `identity_map` (`abate_identity`), `metric_snapshot` (`abate_protected_compute`) | Surveillance decoys dropped (`0` writes); clean batches pseudonymized & appended; `STALE` warned |
| **Cohort Analytics & Privacy** (`/app/cohorts`) | [`CohortAnalyticsTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/CohortAnalyticsTab.tsx), [`CohortResult.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/CohortResult.tsx) | `GET /api/v2/metrics/definitions`, `POST /api/v2/releases/query`, `GET /api/v2/releases/:id`, `GET /api/v2/releases/:id/export.csv`, `POST /api/v2/metrics/:id/recalculate` | `index.ts` | `domains/privacy/*`, `domains/measure/*` | `metric_definition`, `effective_membership`, `work_fact_revision`, `metric_snapshot` (`abate_protected_compute`); `privacy_decision`, `privacy_release`, `released_artifact`, `disclosure_ledger` (`abate_release_compiler`); `async_job` (`abate_app`) | Cohorts `>= 10` over `>= 28d` without overlap/residual violation return `RELEASED`; unsafe queries return uniform `UNAVAILABLE` |
| **Hazards & Controls (BE-007)** (`/app/hazards`) | [`HazardControlTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/HazardControlTab.tsx), `hazards/*`, [`ApproveButton.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/ApproveButton.tsx) | `POST/GET /api/v2/hazards*`, `/causes*`, `POST/GET/PATCH /api/v2/controls*`, `/approve`, `/start`, `/implementation`, `/verification/*`, `/reopen`, `/disposition`, `/evidence-package` | `routes/control.ts` | `domains/control/*`, `domains/lifecycle/resolve.ts` | `hazard`, `cause`, `intervention`, `approval`, `implementation_receipt`, `evaluation`, `decision_envelope`, `evidence_package`, `evidence_item` (`abate_app`, `write_plane='A'`) | Version-bound SoD-enforced risk assurance loop from Hazard -> Evidence Package |
| **Retention, Legal Hold & Rights** (`/app/retention`) | [`RetentionTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/RetentionTab.tsx), [`CorrectionBanner.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/CorrectionBanner.tsx) | `GET /api/v2/jurisdiction/*`, `GET/POST /api/v2/retention*`, `POST /api/v2/legal-holds*`, `GET /api/v2/entitlements`, `GET /api/v2/policy/resolution`, `POST /api/v2/lifecycle/rights-requests`, `GET/POST /api/v2/corrections*` | `routes/lifecycle.ts` | `domains/lifecycle/*` | `policy_pack`, `tenant_policy_binding`, `retention_class`, `legal_hold`, `retention_run`, `deletion_tombstone`, `rights_request`, `correction` (`abate_app`) + `ObjectStore` | Held records protected; expired unheld purged with tombstones; GDPR erasure works regardless of tier |
| **Legal Sector Pack (SRA)** (`/app/sector-pack`) | [`SectorPackTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/SectorPackTab.tsx) | `GET/PUT /api/v2/tenant/sector-profile`, `GET/POST /api/v2/sector/work-items*` | `index.ts`, `routes/lifecycle.ts` | `domains/lifecycle/sector-pack.ts` | `tenant_sector_setting`, `policy_pack` | Visible only when tenant sector is `LEGAL`/`ACCOUNTING`; maps demands & blocks privileged content |
| **Bounded AI & Actions** (`/app/ai`) | [`BoundedAiTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/BoundedAiTab.tsx), [`AiPanel.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/AiPanel.tsx) | `POST /api/v2/ai/{explain-release,draft-cause,draft-control}`, `POST /api/v2/ai/runs/:id/{accept,discard}`, `GET /api/v2/ai/{runs,quota,kill-switches}`, `POST /api/v2/actions/proposals`, `POST/GET /api/v2/actions*` | `routes/ai-actions.ts` | `domains/ai/*`, `domains/actions/*` | `ai_use_case`, `ai_run`, `ai_kill_switch`, `tenant_ai_quota_config`, `decision_envelope`, `tool_catalog`, `action_attempt` (`abate_app`) | Proposals cite real `RELEASED` artifacts; injections/tampering rejected; actions fenced & reconciled |
| **Outcomes & AI Change (Plane B)** (`/app/outcomes`) | [`OutcomesAiChangeTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/OutcomesAiChangeTab.tsx), [`PlaneBadge.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/PlaneBadge.tsx), [`PermittedClaims.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/PermittedClaims.tsx) | `GET/POST /api/v2/flags`, `GET/POST /api/v2/outcomes/*`, `GET/POST /api/v2/ai-changes*` | `routes/planes.ts` | `domains/performance/*`, `domains/aichange/*` | `feature_flag`, `outcome_definition`, `outcome_evaluation`, `ai_change_profile`, `ai_workdesign_assessment` (`abate_performance`, `write_plane='B'`) | Plane B claims isolated; prohibited safety claims (`400`) & premature closure (`409`) blocked |
| **Transactional Outbox** (`/app/outbox`) | [`OutboxTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/OutboxTab.tsx) | `GET /api/v2/outbox`, `POST /api/v2/outbox/drain` | `index.ts` | `worker/outbox-publisher.ts` | `outbox_event`, `inbox_event`, `dead_letter_event` (`abate_worker`) | Publishes pending events idempotently via inbox dedup; retries/DLQs failures |
| **Append-Only Audit Trail** (`/app/audit`) | [`AuditTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/AuditTab.tsx) | `GET /api/v2/audit-events` | `index.ts` | Direct `withTenant` query | `audit_event` (`abate_app`, append-only trigger) | Paginated immutable audit log for active tenant only |
| **Evidence Verifier & Merkle** (`/app/evidence`) | [`AuditVerifierTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/AuditVerifierTab.tsx) | `GET/POST /api/v2/evidence-packages`, `POST /api/v2/evidence-packages/:id/verify` | `routes/lifecycle.ts` | `domains/lifecycle/evidence-pack.ts`, `platform/merkle.ts`, `platform/object-store.ts` | `evidence_package`, `evidence_item`, `ObjectStore` (`abate_app`) | Browser WebCrypto & Server ObjectStore verify SHA-256 item bytes, Merkle root & manifest hash |
| **Operations & Support (B8)** (`/app/operations`) | [`OperationsTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/OperationsTab.tsx) | `POST /api/v2/support/diagnostic-receipts`, `GET /api/v2/ops/*`, `POST /api/v2/ops/kill-switches`, `POST /api/v2/ops/dead-letters/:id/replay`, `GET /api/v2/evidence/dossier` | `routes/ops.ts`, `index.ts` | `domains/support/*`, `platform/{slo,telemetry}.ts` | `ops_active_tenants`, `ops_connector_health`, `ai_kill_switch`, `dead_letter_event`, `telemetry_request` (`abate_ops`) | Support gets zero-impersonation signed diagnostic receipts, SLOs, 5xx trace, & kill switches |
| **Tenant Isolation & Attack Lab** (`/app/isolation`) | [`IsolationTab.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Tabs/IsolationTab.tsx) | `GET /api/v2/organizations/:crossTenantOrgId` | `index.ts` | `domains/tenant/commands.ts` | `organization` (`abate_app` forced RLS) | Cross-tenant read returns uniform `404 NOT_FOUND` (zero cross-tenant existence leak) |
| **Live Guided Demo** (`/demo`) | [`LiveDemoConsole.tsx`](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/src/components/Demo/LiveDemoConsole.tsx) | Orchestrates `/api/v2/health`, `/contracts/openapi.json`, `/auth/token`, `/organizations`, `/releases/query`, `/hazards`, `/evidence/dossier` | Multiple routes | Full backend stack | Multiple | Interactive 12-step client demonstration with masked cURL & live status checks |

---

## Section 12: Error Handling and Troubleshooting

| Issue / Symptom | Possible Cause | How to Identify | How to Debug | How to Resolve |
|---|---|---|---|---|
| **Login Fails (`401 AUTHENTICATION`) or Dev Token Refused (`403`)** | Missing/expired bearer token, wrong cookie, or `ABATE_DISABLE_DEV_TOKEN=1` / `APP_ENV=staging` rejecting `POST /api/v2/auth/token`. | Inspect API response JSON `{ error: { code, message, requestId } }` and browser DevTools Network tab. | Check `GET /api/v2/ops/requests/:requestId` (if support token available) or backend stdout JSON logs (`requestId`). | In local dev, ensure `APP_ENV=local` and `ABATE_DISABLE_DEV_TOKEN` is unset/`false`; in staging/prod use OIDC PKCE (`POST /api/v2/auth/oidc/callback`). |
| **Session Terminated / CSRF Failure on Logout (`403`)** | Missing `X-CSRF-Token` matching `abate_csrf` cookie, expired `auth_session` row, or idle timeout (`SESSION_IDLE_TIMEOUT_SECONDS`). | `POST /api/v2/auth/logout` returns `403`, or authenticated routes return `401` after `session_revoked`. | Check browser cookies (`abate_session`, `abate_csrf`) and query `auth_session` (`revoked_at`, `expires_at`, `idle_expires_at`). | Call `client.ts` `logoutSession()` (which automatically reads `abate_csrf` cookie into `X-CSRF-Token` header) or re-authenticate via `/login`. |
| **Tenant Selection / Cross-Tenant Errors (`403` / `404`)** | Subject has no active `effective_membership` in selected tenant (`valid_to` expired or wrong tenant), or `principal.active = false`. | `POST /api/v2/auth/select-tenant` returns `403 FORBIDDEN`, or `/organizations/:id` returns `404`. | Check `GET /api/v2/auth/tenants`; verify caller `subject` matches seeded `external_subject` or accepted invite. | Re-select a valid tenant at `/tenants`, or have Tenant Admin issue/activate an invitation + membership. |
| **Unauthorized Action (`403 FORBIDDEN`) for Valid User** | Role lacks capability (e.g., `EMPLOYER_ADMIN` attempting `control.approve`, `VIEWER` attempting write), wrong `X-Abate-Purpose` header, or commercial entitlement suspended. | Banner displays `HTTP 403` with permission or purpose hint; `AccessDeniedScreen` shows current role vs missing privilege. | Inspect `Navbar` active role selector (in dev) or `/api/v2/me` `allowedActions`; inspect `policy/resolution` & `entitlements`. | Switch to an authorized domain role (`RISK_OWNER` / `APPROVER` / `DPO`) or check Super Admin commercial entitlements. |
| **Version Conflict (`409 CONFLICT`) on Approval / Edit / Idempotency** | Missing/stale `If-Match` ETag (`"v1"` vs `"v2"`), material edit invalidated approval, or reusing an `Idempotency-Key` with a different JSON payload. | `PATCH /api/v2/controls/:id`, `POST /approve`, or idempotent POST returns `409` with conflict field indicator. | Compare control `version` in `GET /api/v2/controls/:id` with `If-Match` header; verify fresh UUID `Idempotency-Key`. | Reload hazard/control state to get current ETag and commit with updated version; generate a new `Idempotency-Key` when payload changes. |
| **Backend Fails Startup with Database Error (`ECONNREFUSED` / `FATAL`)** | `ABATE_REQUIRE_PG=1` is set while PostgreSQL container is stopped, or `POSTGRES_HOST` / `DATABASE_URL_*` credentials mismatch `01-roles.sql`. | Backend exits immediately or `/api/v2/health` returns `503 DEGRADED`. | Run `docker compose ps` and `npm --prefix backend run db:audit -- --require-live`. | Run `docker compose up -d postgres objectstore` -> `npm --prefix backend run migrate` -> `npm --prefix backend run seed-demo -- --pg`. (Or unset `ABATE_REQUIRE_PG` for in-memory dev.) |
| **Migration Failure (`permission denied` / `role does not exist`)** | `01-roles.sql` was not executed on fresh Postgres volume before running migrations. | `npm --prefix backend run migrate` stops with `role "abate_app" does not exist` (or `abate_platform_admin`). | Check existing Docker volume (`docker volume ls`); `docker-entrypoint-initdb.d` only runs on **empty** Postgres data directories. | Re-initialize fresh dev DB (`docker compose down -v` and `docker compose up -d postgres`), or run `backend/db/init/01-roles.sql` as Postgres superuser, then run `migrate`. |
| **MinIO / S3 ObjectStore Error (`AccessDenied` / `NoSuchBucket` / `ECONNREFUSED`)** | `OBJECT_STORE_MODE=s3` without MinIO running on `:9000`, wrong `OBJECT_STORE_ACCESS_KEY`, or uncreated bucket. | `POST /api/v2/evidence-packages` or `retention/runs` fails with `500`/`503` storage error. | Check `docker compose ps objectstore`, `OBJECT_STORE_ENDPOINT`, and `OBJECT_STORE_BUCKET`. | Start MinIO (`docker compose up -d objectstore`) or switch to `OBJECT_STORE_MODE=memory` in local non-PG mode. Wait for `initObjectStore()` or create bucket `abate-artifacts`. |
| **Frontend Cannot Reach Backend (`Network Error` / CORS / Proxy `502`)** | Backend not listening on `127.0.0.1:5000`, Vite proxy target mismatch, or `CLIENT_URL` not matching frontend origin. | Frontend shows `"Backend Disconnected"` badge and red network error in Console/Network tab. | Run `Invoke-WebRequest http://127.0.0.1:5000/api/v2/health` (or `curl`) and inspect `frontend/vite.config.ts` / `CLIENT_URL`. | Start backend on port `5000` (`npm --prefix backend run dev`) before testing frontend on `:5173`. |
| **Empty Dashboards or `UNAVAILABLE` / `STALE` Cohort Results** | Database not seeded (`seed-demo`), cohort `< 10` members (`FLOOR`), window `< 28` days (`WINDOW`), overlapping prior release (`OVERLAP`), or `STALE` from late revision. | Cohort Analytics shows `"RELEASE SUPPRESSED (SAFE UNAVAILABLE)"` or `"STALE"`; lists show `0` items. | Check if `ABATE_REQUIRE_PG=1` is on an unseeded DB; inspect `privacy_decision.reason_code` in DB or Cohort Analytics explanation. | Run `npm --prefix backend run seed-demo -- --pg` (non-prod only); use `>= 10` distinct members, `>= 28` day window (or `CLASS_A`), or run `recalculateMetric()`. |
| **Outbox Backlog / Stuck Worker / Dead Letters** | Background worker (`npm --prefix backend run worker`) not running, or subscriber handler failed `>= 5` retries moving event to `dead_letter_event`. | Outbox tab shows `PENDING` backlog or Operations tab shows `deadLetters.length > 0`. | Check `GET /api/v2/outbox`, `GET /api/v2/ops/slo`, and worker terminal logs (`drainOnce()` errors). | Start worker daemon or click **Trigger Worker Drain Loop** in Outbox tab; inspect failed event & use **Replay** with mandatory reason in Operations tab. |
| **CI Failure in Playwright E2E or `wording-lint`** | Local UI wording changed away from test locator, live PG RLS policy missing for new role, or `wording-lint` forbidden phrase introduced. | Check GitHub Actions step log or local linter output. | Run `npm --prefix backend run lint:wording`, `npm --prefix backend run lint:sector-neutrality`, `npm --prefix backend run generate:openapi -- --check`, `npm --prefix frontend run test`. | Fix locator/phrase immediately and re-run all CI checks before committing. |

---

## Section 13: Testing and Verification

Abate enforces automated verification across unit tests, PostgreSQL parity & RLS suites, adversarial security tests, constitutional linters, frontend tests, Playwright browser + Axe WCAG 2.1 AA accessibility suites, and signed release dossier generation.

### 13.1 Backend Test & Security Suites (`backend/package.json`)

- **Core Domain & Invariant Suites (Memory & Live PG Parity):**
  - `npm --prefix backend run test` -> Auth, idempotency, outbox, tenant RLS (`abate_app` vs `abate_worker`).
  - `npm --prefix backend run test-boundaries` -> Constitutional boundary tests: `abate_app` blocked from `metric_snapshot`/`disclosure_ledger`/`identity_map`, Plane A vs Plane B isolation, protected compute/compiler pool separation, no unattributed writes.
  - `npm --prefix backend run test-properties` -> Property-based fuzzing across interval overlaps, privacy thresholds (`n < 10`, `< 28d`, overlap `< 5`, residual `< 5`), and control state machine invariants.
  - `npm --prefix backend run test-ingest` & `test-minimization` -> Schema strictness, surveillance decoy rejection, HMAC pseudonymization, late Revision 2 stale invalidation, webhook signatures.
  - `npm --prefix backend run test-privacy` -> `n >= 10` floor, `28d` Class B/C window, advisory lock race serialization, uniform `UNAVAILABLE`.
  - `npm --prefix backend run test-control` & `test-control-parity` -> 17 BE-007 endpoints, `If-Match` version locking, SoD, material-edit re-approval reset, transfer-of-risk guard, honest `INCONCLUSIVE`.
  - `npm --prefix backend run test-retention`, `test-legal`, `test-sector-registry`, `test-sector-work`, `test-sector-rules`, `test-hold-reference` -> Effective-dated policy packs, legal holds, GDPR Art 17 erasure, tombstone anti-resurrection, open-ended sector registry, SRA/Accounting rules.
  - `npm --prefix backend run test-ai`, `test-ai-evals`, `test-planes`, `test-worker`, `test-ops`, `test-restore` -> Bounded AI 6 validators, monthly quota `429`, 5 kill switches, signed action grants + `UNKNOWN_OUTCOME`, Plane B isolation, outbox DLQ replay, restore anti-resurrection (`reconcile-after-restore`).
  - `npm --prefix backend run test-auth-lifecycle`, `test-admin-matrix`, `test-super-admin`, `test-pilot`, `test-pg-parity` -> OIDC PKCE/MFA, invite acceptance, session idle/absolute expiry + logout revocation, RBAC privilege matrix, four-eyes Super Admin workflows, full PostgreSQL parity.
- **Static & Constitutional Gates:**
  - `npm --prefix backend run build` (`tsc`) & `npm --prefix backend run typecheck:tools`
  - `npm --prefix backend run generate:openapi -- --check` (ensures OpenAPI 3.1 contract matches every frontend `apiClient` call site)
  - `npm --prefix backend run lint:boundaries` (enforces domain/pool boundary imports)
  - `npm --prefix backend run lint:wording` (bans overclaiming phrases unless explicitly negated)
  - `npm --prefix backend run lint:sector-neutrality` (prevents sector jargon leaking into core domain code)
- **Simulations, Security Drills & Release Evidence Dossier:**
  - `npm --prefix backend run sim:30d` -> 30-day multi-tenant simulation harness (`9/9` checks).
  - `npm --prefix backend run drill:kill-switches` -> Verifies all 5 independent kill switches enforce immediate containment.
  - `npm --prefix backend run drill:incident` & `rehearse:key-rotation` -> Operational runbook & secret rotation drills.
  - `npm --prefix backend run verify:evidence` & `build-dossier` -> Runs 15 core suites + 3 standalone verifier checks + 9-step 30-day sim + restore latency check + 5 kill switches + 6 independent challenge adversarial probes (`P0=0`) and outputs `evidence/release-dossier.json`.
  - `npm --prefix backend run check:gates` -> Prints the exact `10`-gate completion ledger (`G1`–`G10`).

### 13.2 Frontend Unit & Browser E2E + Accessibility Suites

- **TypeScript & Linting:**
  - `npx --prefix frontend tsc -p frontend/tsconfig.app.json --noEmit` (TypeScript 5.9.3 IDE config)
  - `npm --prefix frontend run lint` (`oxlint` — 0 warnings, 0 errors)
  - `npm --prefix frontend run build` (`tsc -b` using TS 7.0.2 + `vite build`)
  - `npm --prefix tests run typecheck`
- **Frontend Unit Tests (`vitest`):**
  - `npm --prefix frontend run test` -> Runs 4 suites covering `App`, `urlArchitecture` (URL routing + SEO canonicals + 404 exclusions), `client` helpers, and components.
- **Playwright Browser E2E & WCAG 2.1 AA Accessibility (`tests/e2e/` — 16 specs):**
  - Run against live PostgreSQL + built backend + Vite preview (exact CI flow in `.github/workflows/ci.yml`):
    - `auth-lifecycle.spec.ts` (demo intake, OIDC login, invite issue/accept, logout & back-button protection)
    - `login-and-super-admin.spec.ts` (Super Admin step-up MFA, provisioning, 4-eyes approval queue, audit export)
    - `tenant-admin.spec.ts` (Tenant Admin directory, invites, connector suspend/resume, SoD block on approval)
    - `pilot-oidc.spec.ts` (Hardened OIDC mode verification with dev tokens disabled)
    - `all-tabs-buttons.spec.ts` (Every workspace tab & interactive lab end-to-end)
    - `audit-verifier.spec.ts`, `ingestion-and-minimization.spec.ts`, `privacy-and-hazards.spec.ts`, `retention-and-ops.spec.ts`, `responsive-and-sector-neutral.spec.ts`, `role-nav-and-state-views.spec.ts`, `route-boundaries.spec.ts`, `session-privacy.spec.ts`, `url-architecture.spec.ts`, `error-state.spec.ts`, `a11y.spec.ts` (`@axe-core/playwright` WCAG 2.1 AA).
  - Run command (with PostgreSQL running & seeded):
    ```bash
    npx --prefix tests playwright test --project=chromium
    ```

### 13.3 CI/CD Pipeline (`.github/workflows/ci.yml`)

Two parallel CI jobs gate every push/PR to `main`/`master` and PRs:
1. **`verify` (`PostgreSQL Parity, Constitutional Gates & Frontend Build`):** Starts live PostgreSQL 16.2 (`01-roles.sql` mounted), runs `0001..0095` migrations + rollback/parity check from `0083`, `db:audit --require-live`, `seed-demo --pg`, all 28 PostgreSQL test suites & drills, static linters (`wording`, `sector-neutrality`, `boundaries`, OpenAPI check), `frontend` lint/test/build, CycloneDX SBOM, `npm audit`, container builds (`backend`, `worker`, `frontend`) + Trivy vulnerability scans (`CRITICAL,HIGH`), and `build-dossier` binding container `imageDigests` and SBOM hash.
2. **`e2e-a11y` (`Browser E2E & WCAG 2.1 AA Accessibility`):** Starts live PostgreSQL 16.2 (`01-roles.sql`), migrates + seeds, starts backend + built frontend preview, installs Chromium, and executes all 16 Playwright + Axe specs, uploading HTML reports & traces on failure.

---

## Section 14: Complete Project Status

Based strictly on verified repository code, test runs, and `npm --prefix backend run check:gates` (`backend/tools/check-completion-gates.ts`), the honest status of the Abate platform is:

### 14.1 Fully Implemented & CI-Verified Features
- **Phase 0–8 Architecture & Constitutional Controls:** Multi-role PostgreSQL RLS (`10` distinct DB roles, `0001..0095`), dual-plane separation (Plane A vs Plane B with DB triggers), transactional `runCommand()` + outbox + durable worker + DLQ replay, boundary minimization & HMAC pseudonymization, isolated `identity_map`, deterministic interval privacy compiler (`n >= 10`, `28d`, overlap/residual guards, advisory lock), BE-007 17-endpoint risk assurance state machine, effective-dated policy packs + dual commercial/policy gate + legal holds + tombstones + GDPR Art 17 erasure, offline & browser WebCrypto Merkle Evidence Verifier, Bounded AI 6 validators + monthly quotas + 5 kill switches + fenced action dispatch & `UNKNOWN_OUTCOME` reconciliation, Outcomes & 8-stage AI-Change workflow, and Support zero-impersonation diagnostic receipts + SLOs + Prometheus `/metrics`.
- **Identity Lifecycle & Admin Consoles:** OIDC PKCE + `HttpOnly` cookie sessions + CSRF double-submit protection + server-side idle/absolute expiration & logout revocation; `/login`, `/invite/accept`, `/tenants`, `/request-demo`; governed Super Admin Console (`abate_platform_admin` + four-eyes `admin_approval_request`) and Tenant Admin Console (`EMPLOYER_ADMIN` excluded from risk approval).
- **URL Path Architecture (`ZAB-WEB-URL-001`):** 81 static public/consultation routes + 14 dynamic patterns, `/app/*` workspace routing, real `404` exclusion policy, SEO canonicals, `sitemap.xml`, `robots.txt`, `security.txt`, and `/platform/overview` SSR overview.

### 14.2 Partially Implemented / Locally Simulated Components
- **LLM Gateway (`backend/src/domains/ai/gateway.ts`):** Uses deterministic structured mock adapter (`zoiko-mock-v1`) in local/CI environments when no external provider endpoint is configured (strictly validated by 6 output/citation validators; production provider requires external contract/region approval under `G-30`).
- **Action Providers & Email Delivery (`dispatch.ts`, `mailer.ts`):** `ticket_notification` and `calendar_window` simulate provider responses (including deterministic timeout simulation for `UNKNOWN_OUTCOME` testing); SMTP email sending logs cleanly when `SMTP_HOST` is omitted locally.
- **Enterprise Scale Performance / Volume Benchmarks (`G4`):** Core privacy/query benchmarks pass at fixture/30-day sim scale; formal target-scale load testing (e.g., 10k-seat multi-year backfill under `G-25` / staging soak) is external to local unit runs.

### 14.3 Excluded by Constitutional Design (Never Built)
- Individual employee scoring, leaderboards, or individual dashboard filtering.
- Keystroke logging, webcam/screen capture, email/chat body ingestion, or medical/sick-reason collection (explicitly dropped at Zod `.strict()` boundary and tested by surveillance decoy tests).
- Automatic/unapproved AI creation of hazards, controls, or hazard closures without named human acceptance.
- Support or Super Admin impersonation of tenant users or direct access to tenant workforce/measurement/privacy tables.

### 14.4 Remaining Gates Before External Production Release (`check:gates`: `4/10 PASS | 6/10 PENDING | 0/10 FAIL`)
All engineering implementation gates are green. The `6` `PENDING` gates require **live staging infrastructure execution or named human organizational approvals**:
- **PASS (`4/10`):** `G1` Schema Migration & Runtime Parity, `G2` Boundary Security & Least Privilege, `G4` Scale & Latency SLO Simulation, `G6` Backup, PITR & Anti-Resurrection Readiness.
- **PENDING Organizational / External Execution (`6/10`):**
  - `G3` — Named Privacy Owner written sign-off on deterministic cohort suppression vs calibrated noise (`docs/evidence/gate-signoffs.json`).
  - `G5` — Named Sector Owner / Legal approval on tenant sector scoping (`ADR-005` / `G-06`) & statutory legal retention durations (`G-07`).
  - `G7` — Running [`infra/run-staging-evidence.sh`](file:///c:/Users/aparaziitha%20nitta/Abate/infra/run-staging-evidence.sh) on a real **fixed staging host** with PostgreSQL, MinIO/S3, KMS SSE, real OIDC IdP, and `APP_ENV=staging`.
  - `G8` — **Independent Non-Builder Security Challenge** (`challengeReport.reviewers` signed off by a reviewer who did not author the implementation).
  - `G9` — Named human sign-offs across Security, Privacy, Legal, Operations, and Product Owners.
  - `G10` — Signing the live-environment Release Evidence Dossier via `npm --prefix backend run sign-dossier -- --reviewer ...` (producing `READY FOR RELEASE`).

---

## Section 15: Final Plain-Language Summary Walkthrough

Imagine an organization wants to answer a tough question: *"Is work overload or after-hours boundary intrusion happening inside our teams, are our fixes actually working, and if we introduce new AI tools, are they making work better or quietly breaking workload balance?"*

Normally, companies solve this with invasive employee tracking tools—which destroys employee trust, breaks privacy laws, produces fake productivity vanity metrics, and offers zero audit proof when regulators ask what actually happened.

**Abate solves this from first principles in 8 clear steps:**

1. **Privacy starts at the front door (`IngestionTab`):** Abate connects to time-and-calendar systems strictly through narrow contracts. If any connector tries to send keystrokes, screenshots, email bodies, or sick notes, Abate immediately drops the payload at the door. Employee IDs are converted into one-way tenant-specific cryptographic pseudonyms, while the lookup table sits in a separate locked database vault (`abate_identity`) that the main web server cannot read.
2. **Work data stays honest (`STALE != zero`):** Work intervals are never overwritten; late edits create a new numbered revision while preserving the original record, and if a connector stops syncing, Abate marks dependent numbers **stale** rather than pretending overtime dropped to zero.
3. **Insights are unlocked only for safe group sizes (`CohortAnalyticsTab`):** A separate restricted database engine counts eligible team members over at least a `28`-day window. If fewer than `10` people are in the group—or if comparing two overlapping reports could let someone deduce an individual person by subtraction—Abate refuses to publish the number and simply shows `UNAVAILABLE`.
4. **Found risk turns into accountable action (`HazardControlTab`):** When a verified group metric shows a real pattern (e.g., `25%` out-of-hours work), a Risk Owner logs a **Hazard**, identifies an organizational **Cause** (like unbuffered sprint handoffs), and proposes a **Control**. A separate **Approver** reviews and approves that exact version (`If-Match`). If anyone changes the scope later, the approval automatically resets and must be re-approved. After someone confirms the fix was implemented, a reviewer runs a pre-registered **Verification**—and if the evidence isn't clear yet, Abate calls it `INCONCLUSIVE` instead of faking a green checkmark.
5. **Every claim can be proven years later without trusting anyone (`RetentionTab` & `AuditVerifierTab`):** Legal Holds protect relevant work records from automated cleanup while GDPR erasure requests permanently delete unheld subject data and write a one-way tombstone so wiped records can never silently reappear after a database restore. Any risk decision can be exported as a tamper-evident **Evidence Package** whose files can be verified offline with SHA-256 and Merkle proofs.
6. **AI helps draft, never decides (`BoundedAiTab`):** An AI assistant can summarize released group numbers or draft a hypothesis, but it can only read released group facts, refuses to invent citations or infer individuals, operates under strict monthly budgets and instant kill switches, and every suggestion remains a draft until a named human accepts it.
7. **Productivity never hides safety problems (`OutcomesAiChangeTab`):** When a tenant enables Work-Design Outcomes and AI Change tracking (**Plane B**), productivity gains are physically separated in the database from Risk Assurance (**Plane A**). A system cannot claim *"faster AI throughput proved the hazard is gone"*—the platform blocks those causal claims at the API boundary.
8. **Platform operators and tenant admins stay in their lanes (`SuperAdminConsole`, `TenantAdminTab`, `OperationsTab`):** Platform Super Admins can provision companies or freeze accounts under two-person (four-eyes) approval, and Support can check system health via signed diagnostic receipts—but neither can see employee work logs or privacy outputs. Meanwhile, Tenant Admins manage company users and connectors without being able to self-approve risk controls.

```mermaid
flowchart LR
    S0["Public Site & Demo Request"] --> S1["OIDC Login & Tenant Select"]
    S1 --> S2["Tenant Admin: Users, Invites & Sector Pack"]
    S1 --> SA["Super Admin: Provisioning & 4-Eyes Ops"]
    S2 --> S3["Ingestion: Minimization & Pseudonym Ledger"]
    S3 --> S4["Privacy Compiler: Cohort >= 10, >= 28d -> RELEASED"]
    S4 --> S5["Plane A Risk Assurance: Hazard -> Cause -> Control -> Approval -> Verify"]
    S4 --> S6["Bounded AI Drafts & Fenced Actions"]
    S4 --> S7["Plane B Outcomes & AI-Change Stages"]
    S5 --> S8["Retention, Holds, Art 17 & Merkle Evidence Verifier"]
    SA --> S9["Ops: Receipts, SLOs, Kill Switches & Release Dossier"]
```

---
*End of `ABATE_COMPLETE_END_TO_END_WORKFLOW_AND_DEMO_GUIDE.md` — Verified against repository state on `2026-12-08`.*
