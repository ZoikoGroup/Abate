# Zoiko Abate — Secret Manager / KMS Inventory (`G-09`)

- **Status:** `DRAFT — PENDING INFRA / SECURITY OWNER DECISION`
- **Secret Manager / KMS Provider:** `PENDING — HUMAN DECISION` (e.g., AWS Secrets Manager + KMS, GCP Secret Manager + Cloud KMS, Azure Key Vault, or HashiCorp Vault)
- **Secret Manager Owner:** `_______________________`
- **Target Migration Date:** `YYYY-MM-DD`
- **Runtime Hydration Mechanism (Implemented):** `backend/src/platform/config.ts` (`ABATE_SECRETS_FILE` / `ABATE_SECRETS_DIR`, verified by `test-pilot` and `infra/secrets-csi-example.yaml`, template in `ops/pilot-secrets.example.json`). Outside `local`/`test`, `validateRuntimeConfig()` fails closed on any missing, short (`< 32` chars), default, or shared secret.

---

## 1. Complete Inventory of Secrets to Migrate

| Secret / Credential | Config Key (`backend/src/platform/config.ts`) | Used By | Rotation Cadence & Impact | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Migrator DB Credential** | `DATABASE_URL_MIGRATOR` | Migration job only (`abate_migrator`) | 90 days; dual-password or maintenance-window swap; never mounted in API/worker pods | `PENDING_STAGING_KMS` |
| **Web App DB Credential** | `DATABASE_URL_APP` | Backend API (`abate_app`) | 90 days; rolling restart via secret manager CSI mount | `PENDING_STAGING_KMS` |
| **Worker DB Credential** | `DATABASE_URL_WORKER` | Worker daemon (`abate_worker`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Identity Map DB Credential** | `DATABASE_URL_IDENTITY` | Backend ingestion pseudonym resolver (`abate_identity`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Protected Compute DB Credential** | `DATABASE_URL_PROTECTED_COMPUTE` | Backend metric computation (`abate_protected_compute`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Release Compiler DB Credential** | `DATABASE_URL_RELEASE_COMPILER` | Backend privacy release compiler (`abate_release_compiler`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Performance DB Credential** | `DATABASE_URL_PERFORMANCE` | Backend Plane B routes (`abate_performance`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Ops / Support DB Credential** | `DATABASE_URL_OPS` | Backend `/api/v2/ops/*` (`abate_ops`) | 90 days; rolling restart | `PENDING_STAGING_KMS` |
| **Platform Admin DB Credential** | `DATABASE_URL_PLATFORM_ADMIN` | Backend `/api/v2/admin/*` (`abate_platform_admin`, `0094`) | 90 days; rolling restart; strictly distinct from all other DB roles | `PENDING_STAGING_KMS` |
| **Tenant Session Signing Key** | `AUTH_SECRET` | Backend session cookie derivation (`>= 32` chars, distinct) | 90 days (invalidates active cookies on rotate; users re-authenticate via OIDC) | `PENDING_STAGING_KMS` |
| **Support & Admin Cookie Key** | `SUPPORT_AUTH_SECRET` | `/api/v2/ops/*` receipts & `/api/v2/admin/*` OIDC session cookies (`>= 32` chars, distinct) | 90 days (re-verify via OIDC step-up after rotate) | `PENDING_STAGING_KMS` |
| **Action Grant Signing Key** | `ACTION_GRANT_SECRET` | Bounded AI action grant tokens (`>= 32` chars, distinct) | 90 days; rehearsed in `rehearse:key-rotation` | `PENDING_STAGING_KMS` |
| **Pseudonym & Tombstone HMAC Key** | `PSEUDONYM_SECRET` | Subject pseudonyms (`identity_map`) & deletion tombstones (`recordKeyDigest`) (`>= 32` chars, distinct) | **CRITICAL / DO NOT ROTATE CASUALLY:** changing key breaks pseudonym deduplication and tombstone anti-resurrection; requires formal dual-key re-keying runbook (`ops/runbooks.md` §5) | `PENDING_STAGING_KMS` |
| **Connector Webhook HMAC Secret** | `CONNECTOR_WEBHOOK_SECRET` | Connector webhook authenticity (`webhook-auth.ts`, `G-19`) | 90 days or on connector compromise; rehearsed in `rehearse:key-rotation` | `PENDING_STAGING_KMS` |
| **Object Store Access Key** | `OBJECT_STORE_ACCESS_KEY` | Evidence & tombstone S3 client (`object-store.ts`, `G-20`) | 90 days (or IAM workload identity / IRSA with zero static keys) | `PENDING_STAGING_KMS` |
| **Object Store Secret Key** | `OBJECT_STORE_SECRET_KEY` | Evidence & tombstone S3 client (`>= 32` chars or IAM role) | 90 days (prefer short-lived IAM role / workload identity) | `PENDING_STAGING_KMS` |
| **Prometheus Metrics Bearer Token** | `METRICS_AUTH_TOKEN` | `/metrics` endpoint scrape protection | 90 days; update Prometheus scrape secret simultaneously | `PENDING_STAGING_KMS` |
| **OIDC Client / IdP Configuration** | `OIDC_JWKS_URI`, `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_CLIENT_ID` | Tenant & Admin OIDC login (`oidc.ts`, `support-auth.ts`) | Asymmetric JWKS rotation zero-downtime (rehearsed in `rehearse:key-rotation`) | `PENDING_STAGING_IDP` |
| **Admin Ingress IP Allow-List** | `ADMIN_IP_ALLOWLIST` | `/api/v2/admin/*` IP restriction (`ADR-007`) | Updated via change control when VPN/bastion egress IPs change; Security Owner decision pending | `PENDING_SECURITY_OWNER` |

---

## 2. Hardening Invariants (Already Enforced in Code)

1. Zero credentials committed in git or baked into `backend/Dockerfile` / `frontend/Dockerfile`.
2. `validateRuntimeConfig()` (`backend/src/platform/config.ts`) enforces distinct values for `AUTH_SECRET`, `SUPPORT_AUTH_SECRET`, `ACTION_GRANT_SECRET`, and `PSEUDONYM_SECRET`, plus distinct non-default DB URLs for all 9 roles outside `local`/`test`.
3. `rehearse:key-rotation` (`backend/tools/rehearse-key-rotation.ts`) verifies zero-downtime OIDC JWKS rollover, `ACTION_GRANT_SECRET` rotation, `CONNECTOR_WEBHOOK_SECRET` rotation, and zero secret leakage into telemetry/error logs.
4. Remaining action: provision chosen cloud secret manager/KMS on the fixed staging host, mount secrets via CSI/env injection, and execute one live staging key-rotation drill.
