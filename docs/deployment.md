# Zoiko Abate — Staging & Pilot Deployment Guide

> **Scope:** Staging and pilot-preparation deployment topology. Do **not** treat this guide as a production readiness claim until all human sign-offs (`G-01`–`G-10`) and the independent challenge (`G-08`) are completed.

## 1. Container & Runtime Hardening

1. **Pinned Base Images:** Use digest-pinned base images (`@sha256:...`) in `backend/Dockerfile` and `frontend/Dockerfile` and deploy via `infra/docker-compose.staging.yml`.
2. **Non-Root Execution:** Both backend and frontend containers run as non-root users (`user: "10001:10001"` / unprivileged NGINX).
3. **Secrets From Files (`ABATE_SECRETS_FILE`):** Never pass production/staging secrets via plain-text `ENV` or CLI arguments. Mount a read-only secret file (e.g., `/run/secrets/abate_pilot_secrets.json`) and set `ABATE_SECRETS_FILE=/run/secrets/abate_pilot_secrets.json` (see `ops/pilot-secrets.example.json` for required keys including `DATABASE_URL_PUBLIC_INTAKE`).
4. **Dev Token Endpoint Disabled (`404`):** Set `APP_ENV=staging` and `ABATE_DISABLE_DEV_TOKEN=1`. Requests to the dev token issuer `POST /api/v2/auth/token` (and `POST /api/v2/auth/refresh`, `POST /api/v2/auth/support-token`) return `404 NOT_FOUND`. Staging and production refuse to start if `ABATE_DISABLE_DEV_TOKEN` is set to `0`.
5. **Same-Origin Reverse Proxy:** Terminate TLS at the reverse proxy and serve the React SPA (`/`) and Express API (`/api/*`) on the same origin with strict CSP, HSTS, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.

## 2. Database & Object Storage

- **11 Least-Privilege PostgreSQL Roles:** Separate credentials for `abate_migrator`, `abate_app`, `abate_worker`, `abate_identity`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin`, `abate_privacy`, and `abate_public_intake` (strictly `INSERT`-only on `access_request`, `email_verification_token` and `demo_request`).
- **Migrations:** Run `npm --prefix backend run migrate` using `DATABASE_URL_MIGRATOR` prior to starting the backend service.
- **S3 / MinIO Object Lock & WAL Archiving:** Enable bucket versioning and Object Lock (WORM) for evidence bundles and enable PostgreSQL WAL archiving.

## 3. Health, Readiness & Smoke Verification

- **Liveness / Health:** `GET /api/health` returns `200 OK` with PostgreSQL and object-store status.
- **Post-Deploy Smoke Suite:**
  ```bash
  BASE_URL=https://staging.abate.example npm --prefix backend run smoke
  ```
  Verifies `/api/health`, `/api/v2/contracts/openapi.json`, authentication, idempotent replay (`200`), conflict (`409`), missing `Idempotency-Key` (`400`), cross-tenant isolation (`404`), un-onboarded ingestion refusal (`403`), and privacy release query.
- **Playwright & Axe Against Deployed URL:**
  ```bash
  PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_TEST_BASE_URL=https://staging.abate.example npx --prefix tests playwright test
  ```
