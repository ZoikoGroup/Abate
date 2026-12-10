# Pilot Registration & Onboarding — One-Page Owner Decision Brief

- **Status:** `PENDING_HUMAN_SIGNOFF` (Automated agents must not fill in names, approvals, or legal text.)
- **Related Migration:** `backend/db/migrations/0096_registration_onboarding_and_intake_role.sql`
- **Related Ledger:** [docs/governance/open-signoffs.md](./open-signoffs.md)

The engineering workflow for **Request Access → Email Verification → Platform Admin Review & Atomic Provisioning → First-Admin Invite (MFA) → Guided 8-Step Onboarding → Legal Terms Acceptance → Ingestion Unlock → Account & Offboarding** is implemented with safe pilot defaults. Before external pilot intake opens, each named owner must confirm the 6 decisions below:

| # | Decision | Current Engineering Default | Owner(s) | Decision Status | Approved Value / Rationale | Date |
| :---: | :--- | :--- | :--- | :---: | :--- | :---: |
| **1** | **Registration model** | Approval-based `Request Access` only; `self_serve_signup` feature flag stays **OFF** (`false`) | **Product** | `PENDING` | `_______________________` | `YYYY-MM-DD` |
| **2** | **Regions & legal jurisdictions (separate axes)** | Country, data residency (`eu-west-2`, `eu-central-1`, `us-east-1`, `ap-southeast-2`), and `jurisdiction_config_ref` never auto-inferred from country | **Architecture, Legal** | `PENDING` | `_______________________` | `YYYY-MM-DD` |
| **3** | **Terms of Service, DPA & Privacy Notice** | Seeded as `PLACEHOLDER_DRAFT` (`0.1-pilot-placeholder`) in `terms_version`; blocks ingestion until accepted | **Legal, DPO** | `PENDING` | `_______________________` | `YYYY-MM-DD` |
| **4** | **Unapproved access-request retention** | `retain_until` defaults to `90` days; `POST /api/v2/admin/access-requests/prune` deletes expired unapproved rows & verification tokens | **DPO** | `PENDING` | `_______________________` | `YYYY-MM-DD` |
| **5** | **Identity & transactional email provider** | Asymmetric OIDC + MFA for Tenant Admins & Super Admins; SMTP with TLS, SPF, DKIM & DMARC and zero protected data or tracking pixels | **Security, IT** | `PENDING` | `_______________________` | `YYYY-MM-DD` |
| **6** | **Sectors shown on Request Access form** | Launched packs only (`GENERIC`, `LEGAL`) + `"Tell us your sector"` (`OTHER`, enables baseline only; preview packs stay locked `403`) | **Product** | `PENDING` | `_______________________` | `YYYY-MM-DD` |

---

## Engineering Verification Guarantees Already Enforced

1. **Insert-Only Intake Boundary (`abate_public_intake`):** Public submission runs only via `withPublicIntake` (`INSERT` only on `access_request`, `email_verification_token`, `demo_request`; `SELECT`/`UPDATE`/`DELETE` fail closed on PostgreSQL).
2. **Zero Enumeration & Bot Resistance:** Known and unknown emails return identical `202` JSON (`CHECK_EMAIL`), verification codes are submitted in the `POST` JSON body (SHA-256 hashed at rest, single-use, 30m TTL), honeypot + disposable domains are rejected (`400`), and IP/email rate limits return `429 + Retry-After`.
3. **Ingestion Readiness Guard:** Connector ingestion (`POST /api/v2/connectors/*/batches`) refuses data (`403`) until all 8 guided onboarding steps are saved/completed and all 3 legal documents (`TERMS_OF_SERVICE`, `DPA`, `PRIVACY_NOTICE`) are accepted.
4. **Zero Platform-Admin Membership:** Approving a request issues a single-use invite to the customer's first `EMPLOYER_ADMIN`; platform admins never join customer tenants.
