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
- **Review artifacts:** `backend/src/contracts/retention.ts`, `backend/src/fixtures/seed.ts`, `backend/tools/test-phase5-retention.ts` (`10/10` live PG PASS).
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

---

## Settled Release Commit, Dossier Rebuild & Sign-Off Order (`G-27`)

Because `backend/tools/sign-dossier.ts` refuses to sign if `dossier.commitSha !== HEAD` or if uncommitted non-evidence files exist in the working tree, execute the final staging and release steps in this exact order:

1. **Freeze code commit (`C1` on `main`):** Merge the final CI-green commit (`Aditya` -> `main`). Make **zero code changes** after this commit (any P0/P1 code fix resets the sequence from Step 1).
2. **Run fixed-staging evidence on `C1`:** Deploy `C1` to the provisioned staging host (confirming zero live/customer traffic) and run:
   ```bash
   ABATE_MEASURED_ENV="<provider-region-size>" \
   ABATE_ISOLATED_STAGING_WINDOW=1 \
   ABATE_DRILL_OPERATOR="<Real Operator Name>" \
   ABATE_INCIDENT_LEAD="<Real Incident Lead Name>" \
   ./infra/run-staging-evidence.sh
   ```
   Verify `FIXED_ENV_MEASURED` across `slo-benchmark-report.json`, `pg-restore-measurement.json`, `explain-plans-report.json` (`pilotScaleVerified: true`), `kill-switch-drill-report.json` (`allPassed: true`), and `incident-exercise-report.json` (`passed: true`).
3. **Single Evidence + Governance Commit (`C2`):** Copy the fixed-staging evidence reports, the independent reviewer's `evidence/external-challenge-report.json`, and the human-filled `docs/governance/open-signoffs.md`, `adr/decisions-register.md`, and `ops/slo-manifest.v1.yaml` into the repo and create **one** commit (`C2`) containing zero code changes.
4. **Rebuild Dossier at `HEAD = C2`:** Run with the pinned `C1` staging container digests:
   ```bash
   ABATE_IMAGE_DIGESTS='{"backend":"sha256:...","frontend":"sha256:..."}' \
   npm --prefix backend run build-dossier
   npm --prefix backend run check:gates
   ```
   Confirm `9/10 PASS` (only `G10` pending) and confirm `evidence/kill-switch-drill-report.json` retained its `FIXED_ENV_MEASURED` human drill record.
5. **Release Authority Signs at `HEAD = C2`:** The named Release Authority runs `sign-dossier` directly at `C2` (without making any intermediate commit):
   ```bash
   npm --prefix backend run sign-dossier -- \
     --signer="<Full Name>" \
     --role="<Role>" \
     --decision=CONDITIONAL_GO \
     --scope="<pilot-scope>" \
     --conditions="<explicit pilot conditions>" \
     --expiry-days=14
   npm --prefix backend run check:gates
   ```
   Confirm `G10` flips to `PASS` (`10/10 PASS`).
6. **Archive Signed Artifacts (Final Record):** Export/archive `evidence/release-dossier.json`, `frontend/public/release-dossier.json`, and `evidence/dossier-signoff.json` (or commit them as the final release-record commit `C3` and tag the release). **Do not re-run `build-dossier` after signing**, because rebuilding regenerates timestamps/`dossierHash` and invalidates the signature back to `READY FOR REVIEW`.

---

## Ready-to-Send Outreach Templates

### A. To Governance Owners (`G3`, `G5`, `G9`)
> **Subject:** Action Required by Noon Wed Dec 2 — Zoiko Abate Pilot Governance Sign-Off (`<Gate ID>`)
>
> Engineering verification for Zoiko Abate is complete and CI-gated. Before we sign off the pilot release dossier, we need your written governance decision recorded directly in `docs/governance/open-signoffs.md` (and `adr/decisions-register.md` where noted) by **12:00 noon tomorrow (Wed Dec 2)**.
>
> - **Your request:** See `docs/governance/signoff-request-pack.md` — Request `<#>` (`<G3 / G5 / G9>`).
> - **How to record:** Please enter your name, decision, rationale/conditions, and date directly (per project policy, neither engineering nor automated tooling may fill this in on your behalf).
> - **Quick call:** Please let me know a 15-minute slot today if you would like a walkthrough of the supporting artifacts before recording your decision.

### B. To External Independent Reviewer (`G8`)
> **Subject:** Zoiko Abate External Independent Challenge (`G8`) — Brief, Template & Docker Stack
>
> We are ready for the independent adversarial review of Zoiko Abate (`G8`). Because this gate requires someone outside the engineering build team, we are handing over the full local/staging-equivalent stack and brief today:
>
> 1. **Challenge Brief (9 P0 attack vectors + Docker bring-up):** `docs/governance/external-challenge-brief.md`
> 2. **Structured Report Template:** `evidence/external-challenge-report.template.json` (save completed report as `evidence/external-challenge-report.json`)
> 3. **Reproducible Stack:** `docker-compose.yml` + `infra/docker-compose.staging.yml` (live PostgreSQL 16.2 with 10 non-superuser roles, forced RLS, WAL archiving, versioned S3)
>
> Please prioritize the P0 isolation, privacy reconstruction, physical minimization, four-tier admin/OIDC, and evidence-integrity vectors first and share any P0/P1 findings as soon as you hit them so we can triage immediately.

### C. To Named Release Authority (`G10`)
> **Subject:** Zoiko Abate Release Authority Sign-Off (`G10`) — Target Afternoon Wed Dec 2
>
> Engineering changes are frozen on `main` ahead of tonight's fixed-staging evidence run (`G7`). Once staging measurements (`FIXED_ENV_MEASURED`), the independent challenge report (`G8`), and owner sign-offs (`G3`/`G5`/`G9`) are committed together tomorrow midday, we will rebuild `evidence/release-dossier.json` at that final `HEAD` (`9/10 PASS`) and hand it to you for the final `GO` / `CONDITIONAL_GO` / `NO_GO` decision.
>
> You will execute `npm --prefix backend run sign-dossier` directly at that `HEAD` (bound to `commitSha`, `dossierHash`, SBOM SHA-256, pinned backend/frontend image digests, scope, conditions, and expiry). If any upstream gate slips tomorrow, we will keep the dossier at `READY FOR REVIEW` and hold the pilot date open.
