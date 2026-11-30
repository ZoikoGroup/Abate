# Ready-to-Send Human Governance Sign-Off Request Pack (`G9` / `G10`)

- **Purpose:** Concise, self-contained decision briefs for sending every pending sign-off request in `docs/governance/open-signoffs.md` (`Mon Nov 30 Task #1`).
- **Rule:** Automated agents drafted these request packets only. Every decision, named owner, and signature MUST be entered by the accountable human owner in `docs/governance/open-signoffs.md` (and `sign-dossier.ts` for Release Authority).

---

## Request 1 — Privacy Owner (`G-03` / `G3`)
- **Decision needed:** Approve deterministic cohort boundary protection (`n >= 10`, `28`-day Class B window, symmetric difference `>= 5`, parent/child residual `>= 5`, zero noise) **OR** specify calibrated noise parameters (`epsilon`, `delta`, bounded sensitivity).
- **Review artifacts:** `docs/architecture/ADR-002-privacy-compiler.md`, `backend/src/domains/privacy/compile-release.ts`, `backend/tools/test-reconstruction.ts` (`8/8` live PG PASS), `lint:wording` (`0` overclaim violations).
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#1) and §1.

## Request 2 — Product Owner (`G-06` / `G5` Sector Scope)
- **Decision needed:** Approve **Option A (UK Legal-first pilot: `GENERIC` + `LEGAL` only; preview packs locked `403` and unadvertised)** OR **Option B (scoped multi-sector pilot with pack-specific reviews prior to enabling)**.
- **Review artifacts:** `docs/architecture/ADR-006-sector-pack-registry.md`, `docs/governance/sector-neutrality-audit.md`, `docs/governance/sector-regulations-review-pack.md`, `backend/tools/lint-sector-neutrality.ts`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#2) and §6, plus `adr/decisions-register.md`.

## Request 3 — Architecture Owner (`G-04` / `G9` BE-001–010 & ADR-001–005)
- **Decision needed:** Review agent-drafted `BE-001` to `BE-010` reconciliation mapping and `ADR-001`–`ADR-005` against the controlling BE specification documents; approve or log redlines against `CR-01`–`CR-05`.
- **Review artifacts:** `docs/governance/be-spec-reconciliation.md`, `docs/architecture/ADR-001`–`ADR-005`, `adr/source-conflicts.md`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#3) and §5.

## Request 4 — Qualified Regulatory / Legal Reviewer (`G-07` / `G9` Wording)
- **Decision needed:** Sign off on all external, UI, and sector wording (confirming `"SRA-aligned"` workplace control framing with zero regulatory certification overclaims).
- **Review artifacts:** `docs/governance/sector-regulations-review-pack.md`, `backend/tools/wording-lint.ts` (`177` files scanned, `0` violations).
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#4) and §2.

## Request 5 — Data & Governance Owners (`G-07` / `G-21` Retention Durations)
- **Decision needed:** Replace synthetic placeholder retention bounds (`90` days floor / `730` days ceiling, `SYNTHETIC-FIXTURE`) with approved statutory floor/ceiling durations and statutory citations per pack.
- **Review artifacts:** `backend/src/contracts/retention.ts`, `backend/src/fixtures/seed.ts`, `backend/tools/test-phase5-retention.ts` (`9/9` live PG PASS).
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#5) and §3.

## Request 6 — Accountable Pack Reviewer(s) (`G-29` Jurisdiction Pack Content)
- **Decision needed:** Review and record named reviewer + review date for each launched jurisdiction/sector pack (`legal-uk-sra`, `legal-uk-bar`, custom tenant packs).
- **Review artifacts:** `docs/governance/sector-regulations-review-pack.md`, `backend/src/domains/lifecycle/sector-pack.ts`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#6) and §3.

## Request 7 — Product + Governance Counsel (`G-30` Model Provider Terms & Region)
- **Decision needed:** Approve live AI model provider, zero-training DPA terms, and allowed inference region(s) matching tenant data residency.
- **Review artifacts:** `backend/tools/test-ai-evals.ts` (`100%` pass across `explain_release`, `draft_cause`, `draft_control`; `0` safety failures), `backend/src/domains/ai/`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#7) and §7.

## Request 8 — Infra / Operations / SRE Owner (`G7`, `G-09`, `G-10`, `G-11`)
- **Decisions needed:**
  1. Select fixed staging host **provider, region, and machine size** (`adr/decisions-register.md`).
  2. Select **Secret Manager / KMS provider** and named secret owner (`ops/secrets-inventory.md`).
  3. Confirm support coverage hours, escalation roster, and sign measured SLO/restore results after running `./infra/run-staging-evidence.sh`.
- **Review artifacts:** `ops/slo-manifest.v1.yaml`, `ops/runbooks.md`, `ops/secrets-inventory.md`, `infra/run-staging-evidence.sh`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#8) and §4, `adr/decisions-register.md`, `ops/secrets-inventory.md`.

## Request 9 — Product + Governance Owners (`G-32` Customer-Side Pilot Pack)
- **Decision needed:** Finalize customer processing scope/DPA addendum, workforce consultation/transparency notices, DPIA support pack, and pilot operator training using engineering's technical facts pack.
- **Review artifacts:** `docs/governance/customer-pilot-facts-pack.md`.
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#9) and §8.

## Request 10 — Security Owner & DPO (`ADR-007` Four-Tier Admin Governance)
- **Decisions needed:**
  1. Security Owner approval of `ADR-007` + both `DRAFT` admin runbooks (`docs/runbooks/platform-admin-lifecycle.md`, `docs/runbooks/tenant-suspension-and-offboarding.md`).
  2. Security Owner decision on making `ADMIN_IP_ALLOWLIST` mandatory for staging and pilot admin ingress.
  3. DPO approval of pseudonymous/masked cross-tenant admin principal views (zero unmasked path; every view audited).
  4. Product/Security Owner decision on whether initial `EMPLOYER_ADMIN` bootstrap requires four-eyes + customer ticket.
- **Review artifacts:** `docs/architecture/ADR-007-admin-model-stepup-foureyes.md`, `backend/db/migrations/0094_platform_admin_role_and_governance.sql`, `evidence/db-audit-report.json`, `backend/tools/test-super-admin.ts` (`13/13`), `backend/tools/test-admin-matrix.ts` (`5/5`, `258` assertions).
- **Record decision in:** `docs/governance/open-signoffs.md` §0 (#10) and §9.

## Request 11 — Named Release Authority (`G-27` / `G10`)
- **Decision needed:** Confirm named individual authorized to execute `npm --prefix backend run sign-dossier` after `G1`–`G9` close, issuing `GO` / `CONDITIONAL GO` / `NO-GO` bound to commit SHA, SBOM SHA-256, and pinned container image digests.
- **Review artifacts:** `evidence/release-dossier.json`, `backend/tools/sign-dossier.ts`, `docs/governance/open-signoffs.md` §0 (#11) and §5.
