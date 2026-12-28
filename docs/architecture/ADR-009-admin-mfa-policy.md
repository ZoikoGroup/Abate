# ADR-009: Administrative Multi-Factor Authentication (MFA) Claim Policy

- **Status:** Proposed (Pending Security Owner & IT Identity Owner Approval)
- **Date:** 2026-12-22
- **Owners:** Security Owner, IT / Identity Provider Owner

## Context
All tenant administration routes (`/api/v2/tenant-admin/*`) and platform super-admin authentication flows enforce multi-factor authentication in hardened environments (`APP_ENV=staging|production` or `ABATE_DISABLE_DEV_TOKEN=1`) via `assertAdminMfa()` in `backend/src/domains/tenant/auth.ts`.

If a customer's OIDC Identity Provider (IdP) does not emit an accepted MFA claim in the ID/access token, tenant administrators (`EMPLOYER_ADMIN`) will receive HTTP `401 UNAUTHENTICATED` on `/api/v2/tenant-admin/*` until the IdP token configuration is aligned.

## Decision: Accepted OIDC MFA Claims (`hasOidcMfaClaim` in `backend/src/platform/oidc.ts`)
1. **Claim Extraction:** During OIDC JWT verification (`POST /api/v2/auth/oidc/exchange` or asymmetric Bearer JWT authentication), Abate computes `mfaVerified = hasOidcMfaClaim(claims)` and binds `mfa: boolean` into the signed HttpOnly `abate_session` cookie (and verifies it on every refresh).
2. **Configurable Accepted Claim Values (RFC 8176 + NIST 800-63B):**
   - `OIDC_MFA_AMR_VALUES` (comma-separated, case-insensitive; default `mfa,hwk,otp,totp,sms,swk,webauthn,fido`) — matched against the JWT `amr` array. Both tenant admins (`oidc.ts`) and platform operators (`support-auth.ts`) share this single `hasOidcMfaClaim(claims, cfg)` check.
   - `OIDC_MFA_ACR_VALUES` (comma-separated substring list, case-insensitive; default `mfa,aal2,aal3,phr`) — matched against the JWT `acr` string (e.g., add `loa:2fa` for Okta or `ngcmfa` to `OIDC_MFA_AMR_VALUES` for Entra ID).
   - `OIDC_MFA_REQUIRE_ACR` (`1` / `true`, default `false`) — when enabled, requires `acr` to match `OIDC_MFA_ACR_VALUES` rather than accepting `amr` alone.
3. **Environment Behavior:**
   - **Local / Test (`isDevTokenEnabled(cfg) === true`):** `assertAdminMfa` allows synthetic dev-persona tokens so automated tests and local demos do not require a live IdP.
   - **Hardened Staging / Production (`isDevTokenEnabled(cfg) === false`):** `assertAdminMfa` fails closed with HTTP `401 UNAUTHENTICATED` (`"Multi-factor authentication (MFA) is required for administrative access."`) whenever `who.mfaVerified !== true`.
4. **Tenant Admin UI Experience:** When `/api/v2/tenant-admin/*` returns HTTP `401` with the MFA error message, `TenantAdminTab.tsx` surfaces an explicit alert instructing the administrator to sign out and re-authenticate with MFA through their identity provider (with the server `requestId` for support correlation).

## Identity Provider Configuration Checklist (Required Before Staging Cutover)
Before enabling pilot tenants on staging, IT must verify with a real token from the chosen IdP:
- **Microsoft Entra ID:** Conditional Access MFA policy emits `"amr": ["pwd", "mfa"]` (or `["rsa", "mfa"]` / `["ngcmfa"]` — confirm `amr` optional claim is enabled in App Registration Token Configuration).
- **Okta:** Sign-on policy requires MFA; emits `"amr": ["pwd", "otp"]` / `["mfa"]` or `"acr": "urn:okta:loa:2fa:any"` (if using Okta custom `loa:2fa`, confirm `"amr"` includes `mfa`/`otp`/`hwk` or update `hasOidcMfaClaim` under Security Owner sign-off).
- **Auth0:** Post-login Action or MFA enforcement emits `"amr": ["mfa"]` or `"acr": "http://schemas.openid.net/pape/policies/2007/06/multi-factor"`.
- **Google Workspace OIDC:** Standard Google ID tokens do **not** emit `amr`/`acr` by default; Workspace pilots require either SAML/OIDC broker federation (Okta/Entra/Auth0) or Security Owner review of IdP-enforced 2-Step Verification attestation.

## Pilot Customer Communication
Pilot onboarding documentation must explicitly state that all `EMPLOYER_ADMIN` users must authenticate through an IdP policy emitting MFA `amr`/`acr` claims, and IT must validate a live staging admin token before inviting customer admins.
