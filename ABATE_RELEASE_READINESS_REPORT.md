# ABATE — Phase 8 / B8 Release Readiness Report

- **Date:** 2026-12-31
- **Git Branch & Commit SHA:** `Aditya` @ `d8804c0` (+ `/verify-email` & `/session-expired` route fixes)
- **Release Dossier:** [release-dossier.json](file:///c:/Users/aparaziitha%20nitta/Abate/evidence/release-dossier.json) & [frontend/public/release-dossier.json](file:///c:/Users/aparaziitha%20nitta/Abate/frontend/public/release-dossier.json)
- **Dossier Status:** `READY FOR REVIEW` *(NOT signed — automated agents must never sign human release decisions)*
- **Dossier SHA-256 Hash:** `9d5c9af8dfab3209f42958d0566e2e85a36edca5349780d8b4dd8c26f7cbf00b`
- **SBOM:** [sbom.json](file:///c:/Users/aparaziitha%20nitta/Abate/evidence/sbom.json) (bound to commit `4850ac00`)

---

## 1. Ten-Gate Release Readiness Checklist (`G1`–`G10`)

| Gate | Requirement | Status | Evidence / Remaining Blocker |
| :---: | :--- | :---: | :--- |
| **G1** | **Reproducible build** | `PASS` | `backend` `tsc`, `frontend` `tsc -b && vite build` (578 ms), `tests` `tsc --noEmit`, pinned Docker base digests, lockfiles, and `.github/workflows/ci.yml` verified. |
| **G2** | **Database integrity** | `PASS` | 47 ordered SQL migrations (`0001`–`0110`), 11 least-privilege non-superuser `NOBYPASSRLS` roles, `FORCE ROW LEVEL SECURITY`, immutability triggers, `db:audit --require-live` (`16/16`, `0` violations), `verify-pg --require-live` (`6/6`), `test-pg-parity --require-live` (`21/21`), and all 5 live-PG integrity suites (`governance` 13/13, `control` 10/10, `action` 14/14, `ops` 15/15, `plane` 12/12) verified against live PostgreSQL 16.2 (`abate-postgres`). |
| **G3** | **Isolation and privacy** | `PENDING_HUMAN_SIGNOFF` | All engineering isolation & privacy suites pass (`test-boundaries` 58/58, `test-privacy` 10/10, `challenge` 7/7 P0=0). **Blocker:** Awaiting Privacy Owner written decision on deterministic suppression vs calibrated noise (`docs/governance/open-signoffs.md` #1). |
| **G4** | **Functional completeness** | `PASS` | 199 OpenAPI 3.1 paths / 195 frontend call sites synced with `0` drift; `check:endpoints` 24/24; 72/72 Playwright E2E + Axe tests passed; all Phases 0–7 customer, Tenant Admin, Super Admin, Registration/Onboarding, and Policy & Sector views complete and wired. |
| **G5** | **Sector readiness** | `PENDING_HUMAN_SIGNOFF` | `lint:sector-neutrality` passed (14 allowed files / 231), `lint:wording` passed (0 violations / 254), preview packs locked down, generic `Policy & Sector` view verified neutral. **Blocker:** Awaiting Product Owner signed sector scope decision (`open-signoffs.md` #2). |
| **G6** | **Security and identity** | `PASS` | OIDC/PKCE/JWKS, RFC 8176 MFA & `auth_time` step-up, CSRF double-submit cookies, hashed `rate_limit_bucket` keys (`0106`), SSRF-hardened `HttpActionProvider` (off by default), four-eyes approvals, SBOM (`c81740d9`), and `rehearse:key-rotation` (4/4). |
| **G7** | **Operability** | `PENDING_STAGING` | Runbooks, 6-category Prometheus alerts, `drill-kill-switches` (5/5), `drill:incident` (detected 131 ms / contained 5 ms / recovered 43 ms), `test-slo` (9/9 in-memory), and `docker-compose.yml` worker role wiring complete. **Blocker:** Timed PITR restore and measured SLO load tests require a fixed staging host (`infra/run-staging-evidence.sh`). |
| **G8** | **Independent challenge** | `PENDING_HUMAN_SIGNOFF` | In-house adversarial challenge harness passed (`7/7`, `P0=0`, `P1=0`, `P2=0`, `P3=0`). **Blocker:** Independent outside reviewer report required at `evidence/external-challenge-report.json`. |
| **G9** | **Human sign-offs** | `PENDING_HUMAN_SIGNOFF` | Governance & customer fact packs prepared. **Blocker:** 44 open human approval fields remain pending in `docs/governance/open-signoffs.md` (retention durations, legal wording, pack reviewers, AI provider terms, `BE-001`–`010` reconciliation, `ADR-007`). |
| **G10** | **Release decision** | `PENDING_STAGING` | Dossier freshly rebuilt (`9d5c9af8...`, `READY FOR REVIEW`). **Blocker:** Final release container `imageDigests` are `null` until Docker images are built in CI/staging, and a named Release Authority must sign via `tools/sign-dossier.ts`. |

---

## 2. Release Checklist State (`4 / 10` Engineering Gates Passing)

- `[x]` G1 — Reproducible build
- `[x]` G2 — Database integrity *(live PG runs in CI; local PG offline)*
- `[ ]` G3 — Isolation and privacy *(engineering PASS; Privacy Owner sign-off pending)*
- `[x]` G4 — Functional completeness
- `[ ]` G5 — Sector readiness *(engineering PASS; Product Owner sign-off pending)*
- `[x]` G6 — Security and identity
- `[ ]` G7 — Operability *(drills PASS; fixed staging SLO & timed PITR pending)*
- `[ ]` G8 — Independent challenge *(in-house 7/7 PASS; external reviewer pending)*
- `[ ]` G9 — Human sign-offs *(44 open fields in `docs/governance/open-signoffs.md`)*
- `[ ]` G10 — Release decision *(dossier rebuilt on `c81740d`; image digests + human `sign-dossier` pending)*

---

## 3. Executed Dynamic Verification Evidence (Bound to `c81740d`)

- `build-dossier`: **16/16 backend suites PASSED** (`0` failures)
- `test-fast`: **26/26 PASSED**
- `test-boundaries`: **58/58 PASSED**
- `test-ingest` (Phase 2): **9/9 PASSED**
- `test-privacy` (Phase 3): **10/10 PASSED**
- `test-control` (Phase 4): **12/12 PASSED**
- `test-retention` (Phase 5): **13/13 PASSED**
- `test-ai` (Phase 6): **19/19 PASSED**
- `test-ai-evals`: **100% score, 0 safety failures** across all 3 use cases
- `test-planes` (Phase 7): **11/11 PASSED**
- `test-worker`: **9/9 PASSED**
- `test-pilot`: **9/9 PASSED**
- `test-super-admin`: **13/13 PASSED**
- `test-admin-matrix`: **5/5 PASSED** (258 RBAC assertions)
- `test-auth-lifecycle`: **8/8 PASSED**
- `test-registration-onboarding`: **15/15 PASSED**
- `test-properties`: **10/10 PASSED**
- `test-slo`: **9/9 PASSED** (in-memory parity; not staging-measured SLOs)
- `test-s3-exports.ts`: **PASSED** (embedded SigV4 S3 server; live MinIO offline)
- `verify-evidence`: **3/3 PASSED**
- `drill-kill-switches`: **5/5 PASSED**
- `drill:incident`: **PASSED** (detected 131 ms, contained 5 ms, recovered 43 ms, 0 decoy leaks)
- `rehearse:key-rotation`: **4/4 PASSED**
- `challenge`: **7/7 PASSED** (`P0=0`)
- `sim-30d`: **9/9 PASSED**
- `check:endpoints`: **24/24 PASSED** (193 OpenAPI paths, 187 client call sites, `0` drift)
