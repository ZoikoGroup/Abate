# Staging Infrastructure Decisions (Pilot Preparation)

> **Status:** `PENDING` — Staging deployment cannot start until each decision below is recorded by its named owner. Do not enter placeholder values as final decisions.

| # | Decision | Required Details | Owner | Reply-By Date | Recorded Decision |
|---|---|---|---|---|---|
| 1 | **Host / Cloud & Region** | Cloud provider or host, compute sizing, target region (e.g. UK / EU data residency) | `PENDING` | `PENDING` | `PENDING` |
| 2 | **Domain & TLS** | Staging FQDN, TLS certificate issuer/automation, same-origin reverse proxy headers | `PENDING` | `PENDING` | `PENDING` |
| 3 | **OIDC Identity Provider** | IdP tenant, JWKS URI, authorization/token/end-session endpoints, client ID, admin MFA policy | `PENDING` | `PENDING` | `PENDING` |
| 4 | **Secret Manager** | Secret store mechanism hydrating `/run/secrets/abate-secrets.json` (`ABATE_SECRETS_FILE`) | `PENDING` | `PENDING` | `PENDING` |
| 5 | **S3-Compatible Object Storage** | Bucket name, region, versioning + Object Lock (WORM), KMS/SSE configuration | `PENDING` | `PENDING` | `PENDING` |
| 6 | **Transactional Email Provider & DNS** | SMTP/email provider, sender domain, SPF, DKIM, and DMARC alignment (`ConsoleEmailProvider` is refused in staging) | `PENDING` | `PENDING` | `PENDING` |
| 7 | **PostgreSQL & WAL Archiving** | Managed PostgreSQL 16+ or self-hosted PITR volume, WAL archive retention, 11 non-superuser runtime roles | `PENDING` | `PENDING` | `PENDING` |
| 8 | **Access Holders** | Named individuals holding staging host, DB migrator, secret manager, and independent-reviewer access | `PENDING` | `PENDING` | `PENDING` |

## Required Post-Deploy Checks (After Decisions Arrive)

1. Deploy with `infra/docker-compose.staging.yml` (`APP_ENV=staging`, `ABATE_DISABLE_DEV_TOKEN=1`, `ABATE_SELF_SERVE_SIGNUP=0`, `ABATE_EMAIL_PROVIDER` != `console`).
2. Confirm `GET /api/health` returns `200` and `POST /api/v2/auth/dev-token` returns `404`.
3. Run `SMOKE_EXPECT_HARDENED=1 BASE_URL=<staging_url> npm --prefix backend run smoke`.
4. Run `PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_TEST_BASE_URL=<staging_url> npx --prefix tests playwright test`.
5. Run `infra/run-staging-evidence.sh` on the staging host and record measured numbers.
6. Brief the independent external reviewer with the staging URL and `docs/governance/external-challenge-brief.md` (including Vector 10 public registration routes).
