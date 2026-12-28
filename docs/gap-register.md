# Consolidated Gap Register (`G-01` – `G-34`)

Source: `Abate_Completion_Plan_DB_Backend_Frontend.pdf` (Section 3, Pages 5–6).
Severity classes: **P0** constitutional (never waived), **P1** blocks general availability, **P2/P3** bounded with owner and expiry. **Pilot blocker** means it must be closed before real customer data touches the system.

Verified Green Live-PostgreSQL 16.2 CI Runs on `main`:
- PR #66 (`bb9ebcd`): https://github.com/ZoikoGroup/Abate/actions/runs/51338871641
- PR #67 (`22af912`): https://github.com/ZoikoGroup/Abate/actions/runs/51403106735
- PR #68 (`8cdeca0`): https://github.com/ZoikoGroup/Abate/actions/runs/51627861556
- PR #69 (`6752ebd`): https://github.com/ZoikoGroup/Abate/actions/runs/51925544841

| ID | Gap | Sev. | Gate | Status & Owner / Evidence |
|---|---|---|---|---|
| **G-01** | Isolation/boundary suites may run on memDb; memDb and PostgreSQL behaved differently (JSON, FK order, casts) | P1 | G1 | **DONE** — Live-PG 16.2 CI required (`test-pg-parity --require-live`, `db:audit --require-live`); green on [PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841) |
| **G-02** | Hand-written Playwright/Node type stub in `tests/` | P3 | G1 | **DONE** — Real pinned `devDependencies` + lockfile; `tests typecheck` green in [PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841) |
| **G-03** | Privacy method undecided: deterministic suppression only, or calibrated noise | P0 claim | G3 | **BLOCKED (Privacy Owner)** — Deterministic suppression implemented & verified; awaiting written decision on noise vs. suppression |
| **G-04** | `BE-001` to `010` mapping and `ADR-001` to `005` written by the agent without confirmed access to BE documents | P1 | G9 | **BLOCKED (Named BE Reviewer)** — Mapping & ADRs prepared; awaiting human sign-off in `docs/governance/open-signoffs.md` |
| **G-05** | Legal terms leaked into core; no per-tenant sector setting | P1 | G5 | **DONE** — `lint:sector-neutrality` & `test-sector-registry` green on [PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841) |
| **G-06** | No product decision on sector scope ("all professionals") | P1 | G5 | **BLOCKED (Product Owner)** — Legal pack active, others locked in preview; awaiting signed sector scope ADR |
| **G-07** | Legal wording and retention durations unapproved | P0 claim | G9 | **BLOCKED (Legal & DPO)** — Draft notices labelled DRAFT; awaiting approved wording and retention durations |
| **G-08** | Dev token endpoint is the login | Pilot blocker | G6 | **PARTIAL (IT / Security)** — OIDC/JWKS + configurable MFA (`ADR-009`) implemented; live staging IdP token test pending IT |
| **G-09** | Pseudonym HMAC keys, signing keys, DB credentials not in a secret manager | Pilot blocker | G6 | **PARTIAL (IT / Security)** — HKDF versioned pseudonyms + dual-version erasure + Gitleaks CI + `rehearse:key-rotation` done; staging KMS/secret manager pending IT |
| **G-10** | No measured RTO and RPO; no point-in-time recovery | P1 | G7 | **BLOCKED (IT / SRE)** — `infra/docker-compose.staging.yml` + `infra/run-staging-evidence.sh` ready; measured restore pending staging host |
| **G-11** | SLO values are CI-indicative or in-memory | P2 | G7 | **BLOCKED (IT / SRE)** — Manifest-scale load benchmark ready; fixed-environment measurement pending staging host |
| **G-12** | No independent challenge yet | P1 | G8 | **BLOCKED (External Reviewer)** — In-house harness 7/7 P0=0; awaiting external reviewer report (`evidence/external-challenge-report.json`) |
| **G-13** | Endpoint paths differ from the catalog (for example `/ingestion/batches`) | P3 | G4 | **DONE** — `generate:openapi -- --check` enforces 0 drift in CI ([PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841)) |
| **G-14** | Not every button and tab verified | P2 | G4 | **DONE** — `check:endpoints` + Playwright E2E + Axe green in [PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841) |
| **G-15** | Connector state shows `REVOKED`; team wants Suspended | P3 | G4 | **DONE** — Reversible `SUSPENDED`/`RESUMED` + terminal `DISCONNECTED` + async backfill & credential rotation |
| **G-16** | AI per-tenant limit needs atomicity and replay tests | P2 | G4 | **DONE** — Atomic quota, kill switch, `ai_run FOR UPDATE`, and `test-ai` 20/20 |
| **G-17** | Telemetry may carry values | P1 | G6 | **DONE** — Allow-list scrubbing + decoy canary tests (`test-completion`, `challenge`) |
| **G-18** | Per-tenant and per-actor rate limits | P2 | G6 | **DONE** — Hashed rate-limit keys + 429 `Retry-After` (`test-completion`, `test-registration-onboarding`) |
| **G-19** | Connector webhook authenticity and replay protection | P1 | G6 | **DONE** — HMAC + timestamp skew + DB-backed `email_webhook_replay` (`0110_email_webhook_replay.sql`) |
| **G-20** | Durable object storage for evidence and exports | Pilot blocker | G7 | **BLOCKED (IT)** — SigV4 S3 adapter + `test-s3-exports` green in CI ([PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841)); staging bucket pending IT |
| **G-21** | Retention executor, deletion propagation and derived-copy purge | P1 | G2 | **DONE** — Tombstones, dual-version GDPR erasure (`Test 14`), S3 derived-copy purge |
| **G-22** | Restore reconciliation (tombstones, packs, outbox, `UNKNOWN_OUTCOME`) | P1 | G7 | **BLOCKED (IT / SRE)** — Script ready in `infra/run-staging-evidence.sh`; pending staging host |
| **G-23** | DB audit scripts not in CI | P2 | G2 | **DONE** — `db:audit -- --require-live` blocking in `.github/workflows/ci.yml` ([PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841)) |
| **G-24** | Migration runner cannot run `CREATE INDEX CONCURRENTLY`; no schema-drift check | P2 | G2 | **DONE** — Idempotent re-run + `pg_dump` schema-drift check in CI ([PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841)) |
| **G-25** | Indexes and query plans unverified at scale | P2 | G7 | **BLOCKED (IT / SRE)** — `test-explain` ready in `infra/run-staging-evidence.sh`; pending 400k-row staging run |
| **G-26** | Accessibility, responsive layouts and all nine states per screen | P2 | G4 | **DONE** — 58 screens + design-system spacing + `full-journey.spec.ts` + Axe WCAG 2.1 AA at 1280/768/390 |
| **G-27** | Dossier sign-off must bind to commit SHA and image digests | P1 | G10 | **BLOCKED (Release Authority)** — Commit + digest binding enforced in `build-dossier` & `check:gates`; final sign-off pending human |
| **G-28** | Image and dependency hardening, SBOM, scans | P2 | G6 | **DONE** — Digest-pinned images, Trivy + Gitleaks in CI, SBOM in dossier |
| **G-29** | Jurisdiction pack content not reviewed | P1 | G9 | **BLOCKED (Legal & DPO)** — Schema & reviewer fields enforced; awaiting human pack review |
| **G-30** | Model provider terms and region; AI evaluation sets | P1 | G9 | **PARTIAL (Legal & Security)** — `test-ai-evals` blocking in CI + IP-pinned HTTP provider done; live model provider/region approval pending |
| **G-31** | Support without impersonation not independently tested | P1 | G8 | **BLOCKED (External Reviewer)** — Mutual token isolation verified in `test-fast` & `challenge`; external verification pending |
| **G-32** | Customer-side items: scope, consultation or notices, DPIA support, training | Pilot blocker | G9 | **BLOCKED (Product & Legal)** — Engineering fact packs prepared; customer-side governance pending |
| **G-33** | Overclaim wording may return (SRA compliance, GO, differential privacy, production) | P0 claim | G5 | **DONE** — `lint:wording` (258 files, 0 violations) blocking in CI ([PR #69](https://github.com/ZoikoGroup/Abate/actions/runs/51925544841)) |
| **G-34** | "S13" naming and sector extension placement | P3 | G5 | **DONE** — Documented as sector extension with neutral core vocabulary |
