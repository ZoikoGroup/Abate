# Zoiko Abate — Platform Admin & Operations Guide (Pilot)

Platform administration runs in an isolated shell (`SuperAdminConsole`) backed by dedicated least-privilege PostgreSQL roles (`abate_platform_admin` and `abate_ops`).

---

## 1. Zero-Impersonation & Four-Eyes Governance
- **Zero Impersonation**: `SUPER_ADMIN` and `OPS_SUPPORT` credentials are refused on all customer tenant business routes (`/api/v2/organizations`, `/hazards`, `/controls`, `/work-facts`, `/releases`, `/audit-events`).
- **Step-Up Re-Authentication**: Destructive or sensitive platform actions require a recent IdP `auth_time` / step-up verification.
- **Four-Eyes Approval**: Tenant suspension, offboarding approval, sector-pack launch, and `SUPER_ADMIN` user provisioning require a second distinct platform admin to approve (self-approval returns `403 FORBIDDEN`).

---

## 2. Approval-Based Pilot Onboarding
1. Public intake (`POST /api/v2/public/access-requests`) uses the insert-only `abate_public_intake` role and never creates a tenant or enumerates existing accounts.
2. Platform Admins review verified requests in the **Access Request Queue**, approve atomically (creating the tenant + first `EMPLOYER_ADMIN` bootstrap invite without adding platform staff to the tenant), or prune expired unapproved requests per DPO retention policy.

---

## 3. Background Worker, Scheduled Jobs & Safe Errors
- Inspect `GET /api/v2/ops/jobs` (or **Operations & Support**) to monitor:
  - Outbox queue depth, oldest pending lag (`ms`), and unreplayed dead-letter queue (DLQ).
  - Lease-locked **Scheduled Background Jobs** (`retention_sweep`, `outbox_prune`, `connector_freshness_check`, `rate_limit_prune`, `token_and_session_cleanup`) with `lastRunAt`, `nextRunAt`, `state`, and safe `errorCode` + `requestId` references only (never raw stack traces or tenant payloads), plus background tenant export draining.
- Replaying a dead-lettered event requires a support credential and an explicit operator approval reason (`POST /api/v2/ops/dead-letters/:id/replay`).

---

## 4. Monitoring, Dashboards & Staging Pre-Flight
- **Prometheus Scrape**: Configure [ops/prometheus.yml](file:///c:/Users/aparaziitha%20nitta/Abate/ops/prometheus.yml) to scrape `GET /metrics` with `METRICS_AUTH_TOKEN` and load [ops/alerts.prometheus.yml](file:///c:/Users/aparaziitha%20nitta/Abate/ops/alerts.prometheus.yml) + [ops/alertmanager.yml](file:///c:/Users/aparaziitha%20nitta/Abate/ops/alertmanager.yml).
- **Grafana Dashboard**: Provision [ops/dashboards/abate-pilot-overview.json](file:///c:/Users/aparaziitha%20nitta/Abate/ops/dashboards/abate-pilot-overview.json) using the provisioning manifests under `infra/grafana/provisioning/`.
- **Staging Pre-Flight**: Run `npm --prefix backend run preflight:staging` before any pilot cutover to verify hardened secrets, PostgreSQL WAL/PITR, S3 versioning & integrity, OIDC JWKS reachability, and email domain SPF/DMARC DNS alignment.
- **Runbooks**: Follow [ops/runbooks.md](file:///c:/Users/aparaziitha%20nitta/Abate/ops/runbooks.md) for deployment, backup restore + tombstone reconciliation, key rotation, kill switches, and privacy incident response.
