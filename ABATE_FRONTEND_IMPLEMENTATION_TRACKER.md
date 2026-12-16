# ABATE Frontend Implementation Tracker

Final post-implementation tracker for all frontend screens, routes, components, and integrations across Phases 0–7, Authentication, and Administration.

| Area / Screen | Route(s) | Component(s) | Implemented Updates | Status |
|---|---|---|---|---|
| **Enterprise Login** | `/login`, `/auth/sso`, `/auth/callback/:provider` | `LoginScreen.tsx`, `Navbar.tsx`, `App.tsx`, `index.css` | Split-screen enterprise auth layout with architectural guarantees panel, clean auth header (`authPageMode`), show/hide JWT secret toggle, session-expiration banner, inline validation, and links to recovery/verify/register/invite/demo | **Complete** |
| **Account Recovery** | `/forgot-password`, `/reset-password` | `AuthRecoveryScreen.tsx` (NEW) | Dedicated federated OIDC IdP password/MFA recovery & session revocation guidance screen | **Complete** |
| **Standalone Email Verification** | `/auth/verify`, `/auth/confirm` | `AuthRecoveryScreen.tsx` (NEW) | Dedicated verification code confirmation + non-enumerating resend code form wired to live backend APIs | **Complete** |
| **Registration / Pilot Access Request** | `/request-access` | `RequestAccessScreen.tsx` | Full per-field inline validation + live Resend Verification Code button on the post-submit verification step | **Complete** |
| **Demo Request** | `/request-demo` | `DemoRequestScreen.tsx` | Wired to `POST /api/v2/public/demo-requests` with consent & no-employee-data attestation | **Complete** |
| **Accept Invitation** | `/invite/accept`, `/accept-invite` | `AcceptInviteScreen.tsx` | Single-use MFA invitation acceptance wired to `POST /api/v2/auth/invitations/accept` | **Complete** |
| **Tenant Selection & OIDC Switcher** | `/app/select-organization`, `/select-tenant` | `TenantSelectScreen.tsx`, `Navbar.tsx`, `App.tsx` | Fixed OIDC multi-tenant switcher dropdown (`handleSelectTenant` delegates to `handleChooseAuthTenant` when `!devTokenEnabled`) | **Complete** |
| **Access Denied** | `/access-denied` | `AccessDeniedScreen.tsx` | Non-enumerating 403/404 screen; Axe-clean | **Complete** |
| **Super Admin Console** | Isolated shell | `SuperAdminConsole.tsx`, `AccessRequestQueuePanel.tsx`, `App.tsx` | Hardened pre-mount OIDC JWT verification via `POST /api/v2/admin/session/oidc/exchange` (with `GET /api/v2/admin/me` fallback); added Public Inquiries review queue + `ConfirmWithReasonDialog` (`Mark Reviewed` / `Close`) | **Complete** |
| **Tenant Admin & Onboarding** | `/app/onboarding`, `/app/account`, `/app/settings/*` | `TenantAdminTab.tsx`, `OnboardingWizardPanel.tsx`, `App.tsx` | Deep-link route section mapping (`initialSection`) + timezone selector synchronized to saved `tenantInfo.display_timezone` | **Complete** |
| **Public Site & Consultation Portal** | `/platform`, `/contact`, `/participate`, etc. | `PublicSitePage.tsx` | Replaced client-only form stub with live `POST /api/v2/public/inquiries` submission, category mapping, loading & error states | **Complete** |
| **Dashboard, Sidebar & RBAC Guard** | `/`, `/app/dashboard` | `DashboardTab.tsx`, `Sidebar.tsx`, `App.tsx` | Server-driven `allowedNav` enforced in both `Sidebar` and `App.tsx` tab render (returns `<StateView state={{ kind: "unauthorized" }} />` on unauthorized hash jumps) | **Complete** |
| **Phase 1–2: Orgs, Isolation, Outbox, Ingestion** | `#tab=organizations`, `isolation`, `outbox`, `ingestion` | `OrganizationsTab.tsx`, `IsolationTab.tsx`, `OutboxTab.tsx`, `IngestionTab.tsx` | Verified end-to-end (strict Zod, idempotency, staleness, decoy lab) | **Complete** |
| **Phase 3: Cohort Analytics & Privacy** | `#tab=analytics` | `CohortAnalyticsTab.tsx`, `CohortResult.tsx` | Verified end-to-end (k>=10, overlap/residual suppression, CSV parity) | **Complete** |
| **Phase 4: Hazards & Controls** | `#tab=hazards` | `HazardControlTab.tsx`, `Tabs/hazards/*` | Verified end-to-end (state machine, version-bound `If-Match` approvals, verification, evidence export) | **Complete** |
| **Phase 5: Retention, Holds, Audit & Verifier** | `#tab=retention`, `audit`, `verifier` | `RetentionTab.tsx`, `AuditTab.tsx`, `AuditVerifierTab.tsx`, `CorrectionBanner.tsx` | Verified end-to-end (WebCrypto Merkle verification, holds, erasure, corrections) | **Complete** |
| **Phase 6: Bounded AI & Actions** | `#tab=ai` | `BoundedAiTab.tsx`, `AiPanel.tsx` | Added defense-in-depth `!devTokenEnabled` guard on kill-switch toggle handler | **Complete** |
| **Phase 7: Outcomes & AI Change** | `#tab=outcomes` | `OutcomesAiChangeTab.tsx`, `PlaneBadge.tsx`, `PermittedClaims.tsx` | Verified end-to-end (Plane A/B separation, 8-stage AI change workflow) | **Complete** |
| **Sector Pack & Consultation Gate** | `#tab=sector` | `SectorPackTab.tsx` | Replaced client-side consultation preview stub with persisted `POST`/`GET /api/v2/sector/consultations` attestations under Forced RLS + append-only audit trail | **Complete** |
| **Session Lifecycle** | Global | `App.tsx`, `api/client.ts` | Proactive 15-minute `POST /api/v2/auth/session/refresh` renewal loop + clean 401 session-expired redirect & banner | **Complete** |
