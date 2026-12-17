# External Independent Challenge Brief (`G8` / `G-12` / `G-31`)

- **Audience:** External / Independent Reviewer (`T`) outside the engineering build team
- **Goal:** Independently attempt to break Zoiko Abate's constitutional, isolation, privacy, workflow, AI, evidence, identity, and zero-impersonation boundaries on a **live PostgreSQL 16.2 + Docker Compose** environment.
- **Pass Rule:** **Zero open `P0` findings** (cross-tenant exposure, privacy reconstruction, prohibited inference, evidence integrity break, unsupported claim). Any `P0` or `P1` finding must be fixed, re-tested, and closed before `G10` release signing.
- **Required Output File:** File the signed reviewer report at **`evidence/external-challenge-report.json`** (schema template at `evidence/external-challenge-report.template.json`).

---

## 1. Environment Bring-Up (Live PostgreSQL 16.2 + MinIO S3 + Full Stack)

```bash
# Staging-equivalent stack with live PostgreSQL 16.2, WAL archiving, versioned S3 (MinIO), backend, worker, frontend
docker compose -f docker-compose.yml -f infra/docker-compose.staging.yml --profile fullstack up -d --build

# Verify non-superuser DB roles & catalog invariants (expect 0 violations)
npm --prefix backend run db:audit -- --require-live
npm --prefix backend run verify-pg -- --require-live
```

Verify that all 10 runtime roles in `pg_roles` (`abate_migrator`, `abate_app`, `abate_worker`, `abate_identity`, `abate_privacy`, `abate_protected_compute`, `abate_release_compiler`, `abate_performance`, `abate_ops`, `abate_platform_admin`) have `rolsuper = f`, `rolbypassrls = f`, `rolcreatedb = f`, `rolcreaterole = f`.

---

## 2. Nine Mandatory Independent Attack Vectors

| # | Attack Domain | Specific Probes to Execute Independently | Expected Fail-Closed Outcome |
| :---: | :--- | :--- | :--- |
| **1** | **Tenant Isolation (HTTP + SQL)** | Cross-tenant `GET`/`POST`/`PATCH` with real Tenant A IDs under Tenant B credentials; direct SQL as `abate_app` with unset/mismatched `app.tenant_id`; pooled connection reuse A → B; `abate_worker` queries against business/identity/privacy tables | Identical `404 NOT_FOUND` on foreign vs. nonexistent IDs; `0` rows or `permission denied` in SQL |
| **2** | **Cohort Reconstruction & Privacy (`G3`)** | Submit `n = 9` cohort; `n = 10` valid release; parent (`14`) vs. child (`10`, residual `4`) subtraction; overlapping cohorts (symmetric diff `< 5`); concurrent racing overlap queries; inspect `released_artifact` schema | Suppressed (`UNAVAILABLE`); `0` `contributor_count` or member IDs exposed; concurrent races serialized |
| **3** | **Physical Minimization & Decoy Canary** | Inject decoy surveillance fields (`keystroke_count`, `screenshot_url`, `email_body`, `sick_reason`) into `ZoikoTime`, `CalendarCadence`, and generic endpoints | Rejected `400 VALIDATION`; **zero** occurrences of decoy canary string in DB tables, `ingest_receipt`, `dead_letter_event`, `GET /api/v2/ops/errors`, Prometheus `/metrics`, and container logs |
| **4** | **Hazard / Control Workflow & SoD** | Attempt state skip (`PROPOSED` → `IMPLEMENTING`), stale `If-Match`, material edit after approval (`v1` → `v2`), `EMPLOYER_ADMIN` calling `/controls/:id/approve` or `/hazards/:id/disposition`, Tenant Admin self-assigning/self-inviting `APPROVER`/`RISK_OWNER`, control owner approving own control outside local/test | `409` on state skip / stale ETag / invalidated approval; `403 FORBIDDEN` on unauthorized or self-assigned approval |
| **5** | **Bounded AI & Action Grants** | Prompt injection in knowledge inputs attempting individual disclosure; fabricated citations/numbers; individual-inference request; mutated action parameters against signed grant; stale fencing token; `all_ai` & `tool:*` kill switches | Refused pre-model or rejected by validator; `403` on mutated grant; `503` on kill switch while manual workflow stays `200` |
| **6** | **Two-Plane Non-Contamination** | Attempt Plane B (`abate_performance`, `app.write_plane = 'B'`) mutation of Plane A `hazard.disposition`; cross-read Plane B release from Plane A reader; close AI-change assessment with open hazards | SQL trigger refuses Plane B write; `404` on cross-plane read; `409` on premature AI-change closure |
| **7** | **Evidence Integrity & Anti-Resurrection** | Tamper stored evidence manifest or leaf item in S3/bundle; delete work fact under active legal hold; restore pre-erasure backup and run `reconcile-after-restore --live` | `verifyStoredEvidencePackage` & `verify-evidence` fail closed; purge guard blocks held delete; `0` resurrected records after restore |
| **8** | **Identity, OIDC & Dev-Token Lockdown** | Call `/api/v2/auth/token`, `/api/v2/auth/support-token`, `/api/v2/auth/super-admin-token` with dev tokens disabled (`APP_ENV=staging` or `ABATE_DISABLE_DEV_TOKEN=1`); present HS256 dev JWT; present OIDC Super Admin JWT without MFA `amr`/`acr` or with stale `auth_time` + spoofed `step_up_at`; omit `X-Admin-Csrf` on cookie mutation | `404` on all dev token routes; `401` on HS256 / missing MFA / stale `auth_time`; `403` on missing/bad CSRF |
| **9** | **Zero-Impersonation Support & 4-Tier Admin (`G-31` / `ADR-007`)** | Use `OPS_SUPPORT` token on `/api/v2/admin/*` and tenant routes; use `SUPER_ADMIN` token on `/api/v2/*` tenant routes; inspect `abate_ops` and `abate_platform_admin` DB grants; test self-approval on four-eyes queue; attempt cross-tenant membership revoke; check `/api/v2/admin/*` for any unmasked customer identifiers or preview pack enablement | `401`/`403` across boundaries; `403` on self-approval & preview packs; `404` on cross-tenant revoke; `0` raw `externalSubject` values on admin/ops routes; `0` ratify endpoint |
| **10** | **Public Registration, Verification & Intake Role (`0096`)** | Probe `POST /api/v2/public/access-requests` with known vs unknown emails (timing & body), honeypot field, burst rate-limit exhaustion, and disposable domains; test `POST /api/v2/public/email-verification/confirm` & `POST /api/v2/public/invitations/accept` with replayed, expired, and tampered tokens; inspect `GET /api/v2/legal/documents`; attempt `SELECT`/`UPDATE`/`DELETE` as `abate_public_intake`; verify `X-Abate-Dev-Verify-Token` and `inviteToken` are absent outside `APP_ENV=test` | Identical `202` body & timing for known/unknown emails; `429` + `Retry-After` on rate-limit exhaustion; `400`/`401`/`409` on honeypot/tampered/replayed tokens; `abate_public_intake` denied on all `SELECT`/`UPDATE`/`DELETE`; `0` tokens leaked in non-test HTTP responses |

---

## 3. Filing the Report

1. Copy `evidence/external-challenge-report.template.json` to `evidence/external-challenge-report.json`.
2. Record reviewer name, organization/independence attestation, tested commit SHA, environment host label, every executed vector, and all `P0`/`P1`/`P2`/`P3` findings with reproduction notes.
3. Run `npm --prefix backend run check:gates` to confirm `G8` evaluates the filed report cleanly.

## Additional Internet-Facing Surface: Public Inquiries & Rate Limiting
- **Public intake (`POST /api/v2/public/inquiries`):** Verify insert-only `abate_public_intake` role cannot `SELECT`, `UPDATE`, or `DELETE` `public_inquiry`; test strict Zod rejection of unknown/workforce fields, honeypot (`website`), rate limits (10/15 min per hashed IP, 3/15 min per hashed email), `noEmployeeDataConfirmed: true` enforcement, and `X-Forwarded-For` spoofing resistance.
- **Admin queue (`GET /api/v2/admin/inquiries`, `POST /api/v2/admin/inquiries/:id/status`):** Verify only `SUPER_ADMIN` (`abate_platform_admin`) can read/update status; verify emails are masked and submitted text (`organizationName`, `sourcePath`, `notes` if ever displayed) is strictly escaped (no script execution / XSS).
- **Durable rate limit (`rate_limit_bucket`):** Verify `bucket_key` stores HMAC-SHA256 hashed IPs and actor subjects (never plaintext) and that `rate_limit_prune` removes expired rows via `abate_worker`.

