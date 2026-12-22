# ABATE — Enterprise UI Redesign Report

- **Date:** 2026-12-22
- **Git Branch & Base Commit:** `Aditya` @ `c81740d`
- **Design Reference:** Abate Redesigned Shell & Key Screens + Modern Enterprise SaaS Guidelines
- **Accessibility Guidance:** Shell navigation, collapsible rail, mobile drawer focus trapping, breadcrumbs, and menu disclosures follow **Modern Web Guidance** accessibility patterns.

---

## 1. Visual Design System & Typography

| Token / System | Implementation | File(s) |
| :--- | :--- | :--- |
| **Sidebar Surface** | Deep plum / dark purple (`#2B1B38`, border `#1B1024`) spanning full viewport height (`position: sticky; height: 100vh`) | `frontend/src/styles/design-system.css`, `frontend/src/components/Sidebar.tsx` |
| **Page Canvas** | Warm off-white / ivory (`#F6F4EF`) | `frontend/src/styles/design-system.css`, `frontend/src/index.css` |
| **Cards & Panels** | Crisp white (`#FFFFFF`), `1px solid #EAE6DC` borders, subtle shadow elevation | `frontend/src/styles/design-system.css` |
| **Typography** | `"Inter", "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` and `"Geist Mono", "JetBrains Mono", ui-monospace, ...` (strictly respecting `Content-Security-Policy: font-src 'self' data:` — zero external CDN font requests) | `frontend/src/index.css` |
| **Spacing Grid** | Strict 8px scale (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`, `40px`) | `frontend/src/styles/design-system.css` |
| **Controlled Coral Accent** | `#E26D5A` for non-text active left markers & chart bars; `#B84230` WCAG 2.1 AA contrast-safe fill for primary action buttons | `frontend/src/styles/design-system.css` |
| **Iconography** | Self-hosted zero-dependency **Lucide-compatible** 24×24 SVG stroke icon library (`strokeWidth={1.75}`, `aria-hidden="true"`), replacing mixed Unicode/emoji glyphs across shell, sidebar, header, notifications, AI, policy, and audit screens | `frontend/src/components/ui/Icons.tsx` |
| **Reduced Motion** | `@media (prefers-reduced-motion: reduce)` honored globally | `frontend/src/styles/design-system.css`, `frontend/src/index.css` |

---

## 2. Shell Architecture Transformation

### Before
- Stacked two-row dark-aubergine `Navbar` sitting *above* a dark-aubergine `Sidebar`, plus a third `WorkspaceStrip` bar inside `.app-main`.
- Mixed Unicode glyphs (`◈`, `▦`, `⇄`, `◔`, `⛨`, `✓`, `✦`, `◫`, `Ω`, `✨`, `🛡️`, `↻`).
- Verbose phase-suffixed navigation labels (`Ingestion & Work Ledger (Phase 2)`, `Cohort Analytics & Privacy (Phase 3)`).
- No user profile footer in the sidebar and profile/session actions scattered as raw buttons in the top header.
- `Policy & Sector` hidden when a tenant used the `GENERIC` sector pack.

### After
- **Full-height Left Sidebar (`Sidebar.tsx`)**:
  - Top: Abate brand lockup (`A` mark + `ZOIKO ABATE / Risk & Work Design`), collapse toggle (`264px` ↔ `72px`), active Tenant/Organization context card (name, region, active sector pack tag), and synthetic demo notice when `devTokenEnabled`.
  - **Workspace**: `Overview`, `Organizations`, `Connections`, `Analytics`, `Hazards & Controls`, `Evidence`, `AI Assistant`, `Outcomes & AI Change`.
  - **Administration**: `Users & Roles`, `Data Lifecycle`, `Policy & Sector` (now available to authorized governance roles on **both** generic and active-pack tenants without ever showing legal terminology when `GENERIC`), `Audit Log`, `Operations & Support`, `Help & API Docs`.
  - **Demo / Sandbox** (strictly rendered when `devTokenEnabled === true`): `Live Demo Console`, `30-Day Simulation (Simulation)`, `Tenant Isolation Lab`, `Transactional Outbox`, `System Invariants`.
  - Bottom: Anchored **User Profile & Current Role** card (initials avatar, principal subject, formatted active domain role, click-to-open Account & Sessions).
  - Mobile (`<= 900px`): Collapses cleanly into an accessible modal drawer with focus trap, backdrop click-to-close, `Escape` close, and focus restoration.
- **Unified White Sticky Enterprise Header (`Navbar.tsx` + `WorkspaceStrip.tsx`)**:
  - Single streamlined white bar inside `.workspace-main-col` with: Breadcrumb navigation, Search / Jump-to-view combobox (`#workspace-quick-jump`), active organization selector (`#tenant-select` / `#oidc-tenant-select`), role badge/selector (`#role-select`), system health indicator (`Backend Connected (v1.0.0)`), Refresh button, Notifications bell popover (`NotificationCenter`), session countdown timer, accessible **User Profile Menu** (`Account & Sessions`, `End All Sessions`), and `Sign Out`.
  - Standalone authentication routes (`authPageMode === true`) render a minimal clean auth header without workspace controls.

---

## 3. Screen-by-Screen Standardization

| Screen | Component(s) | Redesign Updates |
| :--- | :--- | :--- |
| **Login & Auth Screens** | `LoginScreen.tsx`, `AuthRecoveryScreen.tsx`, `TenantSelectScreen.tsx`, `SessionExpiredScreen.tsx`, `AccessDeniedScreen.tsx` | Unified split-screen auth layout under clean white auth header with controlled coral markers and crisp input/button tokens. |
| **Overview** | `DashboardTab.tsx` | `PageHeader`, live KPI cards, source freshness/quality states (`VALID`/`PARTIAL`/`STALE`), authorized module tiles, recent audit summary. |
| **Organizations** | `OrganizationsTab.tsx` | Hierarchy tree + table view + unit details & memberships. |
| **Connections** | `IngestionTab.tsx` & `workspace/*.tsx` | `Connections`, `Connection Details`, `Ingestion History`, `Work Ledger` panels with clear outage vs `NO_NEW_DATA` distinctions. |
| **Analytics** | `CohortAnalyticsTab.tsx` & `analytics/*.tsx` | `Analytics`, `Metric Details`, `Privacy Release` panels with suppression-safe `MetricBarChart` and `CohortResult`. |
| **Hazards & Controls** | `HazardControlTab.tsx` & `hazards/*.tsx` | 6-stage risk-assurance workflow (`Hazard Details`, `Cause Review`, `Controls & Approvals`, `Implementation & Verification`, `Evidence Export`) with distinct lifecycle vs verification vs disposition badges. |
| **Evidence & Verification** | `AuditVerifierTab.tsx` | Standardized header, package inspection, WebCrypto SHA-256 + Merkle inclusion proof explorer. |
| **AI Assistant** | `BoundedAiTab.tsx`, `AiPanel.tsx` | Replaced off-palette indigo (`#6366F1`) / slate inline styles with Abate aubergine/ivory tokens, Lucide icons, interactive citation badges, uncertainty callout, and calm AI-disabled fallback. |
| **Outcomes & AI Change** | `OutcomesAiChangeTab.tsx` & `outcomes/*.tsx` | Separated Plane B outcomes and 8-stage AI Work-Design Risk stepper (`PlaneBadge`, `PermittedClaims`). |
| **Users & Roles** | `TenantAdminTab.tsx` & `tenant-admin/*.tsx` | Modularized administration console aligned with sidebar `Users & Roles`. |
| **Data Lifecycle** | `RetentionTab.tsx` | Standardized `PageHeader`, 4-card KPI strip, retention classes, legal holds, rights requests, tombstones. |
| **Policy & Sector** | `SectorPackTab.tsx`, `SectorPackSelector.tsx` | Now serves both **Generic** (neutral core invariants, Dual-Gate Commercial Entitlement vs Jurisdiction Policy KPIs, sector pack selector — zero `"Legal Sector Pack"` labels when `GENERIC`) and **active sector packs** with Lucide icons and standardized cards (zero emojis/legacy slate colors). |
| **Audit Log** | `AuditTab.tsx` | Upgraded from legacy `.card` markup to `PageHeader`/`Card` with Lucide `DownloadIcon`/`RefreshCwIcon`, allow-listed filters, and async export history table. |
| **Notifications** | `NotificationCenter.tsx` | Replaced bell/close glyphs with Lucide `BellIcon`/`XIcon`, unread coral badge, design-system popover styling. |
| **Search & Jump-to-View** | `SearchInput.tsx`, `WorkspaceStrip.tsx` | Replaced Unicode search/clear glyphs with Lucide `SearchIcon`/`XIcon`, aligned route labels with the redesigned sidebar. |
| **Operations & Support** | `OperationsTab.tsx` & `operations/*.tsx` | Standardized B8 diagnostics, SLO status, kill switches, and release dossier viewer. |

---

## 4. Verification Summary

- `frontend` `oxlint`: **0 warnings, 0 errors** across 116 files.
- `frontend` unit tests: **12/12 suites PASSED** (including updated `sidebar.test.tsx`).
- `frontend` build (`tsc -b && vite build`): **PASSED** in 578 ms.
- `backend` `lint:sector-neutrality`: **PASSED** (14 allowed files / 231 scanned).
- `backend` `lint:wording`: **PASSED** (0 overclaim violations / 254 scanned).
- `tests` `typecheck` (`tsc -p tsconfig.json --noEmit`): **PASSED**.
