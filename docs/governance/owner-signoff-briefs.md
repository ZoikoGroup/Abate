# Zoiko Abate — Pilot Sign-Off Briefs Grouped by Owner

> **Purpose:** Consolidates all 44 open fields in `docs/governance/open-signoffs.md` (plus `docs/governance/registration-onboarding-decisions.md` and `docs/governance/staging-decisions.md`) into **one concise brief per owner** so no owner receives fragmented questions.
> **Rule:** Automated agents MUST NOT enter any approver name, decision, signature, or date. Fill in `[Name]` and `[Reply-By Date]` when sending.

---

## Brief 1 — Privacy Owner (`G-03` / `G3` / `ADR-002`)
- **Covers `open-signoffs.md`:** Section 0 (#1), Section 1
- **Decision Needed:** Approve deterministic suppression (`n >= 10`, Class B `>= 28d`, symmetric difference `>= 5`, parent/child residual `>= 5`, zero noise injection, no `"differential privacy"` wording) **OR** specify calibrated noise parameters (`epsilon`, `delta`, bounded sensitivity).
- **Evidence Pack:** `docs/architecture/ADR-002`, `backend/src/domains/privacy/compile-release.ts`, `backend/tools/test-privacy.ts`
- **What It Blocks:** Gate `G3` (Isolation and privacy) and final wording for privacy release disclosures.
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need your decision on the privacy release method (deterministic suppression only vs. calibrated noise). What we need: written approval of the `10 / 28d / 5 / 5` deterministic suppression floor or noise parameters in `open-signoffs.md` §1. Why it matters: this blocks Gate G3 and customer privacy-method disclosures. Please reply by [Date]. The evidence is in `docs/governance/open-signoffs.md` (§1) and `backend/src/domains/privacy/compile-release.ts`. We can walk you through it in 20 minutes.

---

## Brief 2 — Legal & DPO (`G-07` / `G-21` / `G-29` / `G-30` / `G-32` / `G9`)
- **Covers `open-signoffs.md`:** Section 0 (#4, #5, #6, #7, #9, #10), Sections 2, 3, 7, 8, 9; `registration-onboarding-decisions.md` (#3, #4)
- **Decisions Needed:**
  1. Finalize real **Terms of Service**, **DPA**, and **Privacy Notice** (currently `PLACEHOLDER_DRAFT` labeled *"Draft pending legal review"*).
  2. Set approved **retention durations** (floor/ceiling days & statutory citations) replacing synthetic `90`/`730` placeholders for `legal-uk-sra` / `legal-uk-bar`, plus retention period for unapproved `access_request` records.
  3. Complete external/regulatory wording review (`"SRA-aligned"` workplace control framing, UK Legal pack text) and approve pseudonymous/masked cross-tenant admin principal views (`GET /api/v2/admin/tenants/:tenantId/principals`).
  4. Approve AI model provider DPA/zero-training terms and region eligibility, and review the customer-side pilot pack (`customer-pilot-facts-pack.md`).
- **Evidence Pack:** `docs/governance/open-signoffs.md` (§2, §3, §7, §8, §9), `docs/governance/sector-regulations-review-pack.md`, `docs/governance/customer-pilot-facts-pack.md`, `docs/governance/registration-onboarding-decisions.md`
- **What It Blocks:** Real customer registration/onboarding (ingestion requires accepted legal terms) and Gate `G9`.
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need your Legal/DPO decisions on the final Terms/DPA/Privacy Notice, retention durations (including unapproved access requests), regulatory wording review, masked admin principal views, and AI model provider DPA terms. What we need: redlines or sign-off recorded in `open-signoffs.md` (§2, §3, §7, §8, §9) and `registration-onboarding-decisions.md`. Why it matters: real onboarding and Gate G9 cannot close on draft placeholder documents. Please reply by [Date]. The evidence is in `docs/governance/open-signoffs.md` and `docs/governance/customer-pilot-facts-pack.md`. We can walk you through it in 20 minutes.

---

## Brief 3 — Architecture & Security Owners (`G-04` / `G-30` / `ADR-006` / `ADR-007` / `G9`)
- **Covers `open-signoffs.md`:** Section 0 (#3, #7, #10), Sections 5, 7, 9; `registration-onboarding-decisions.md` (#2, #5)
- **Decisions Needed:**
  1. Review and approve agent-drafted `docs/governance/be-spec-reconciliation.md` (`BE-001`–`BE-010`) and `ADR-001` through `ADR-007` plus both `DRAFT` admin runbooks.
  2. Confirm whether `ADMIN_IP_ALLOWLIST` is mandatory for staging and pilot admin ingress, and whether first `EMPLOYER_ADMIN` bootstrap requires four-eyes + customer ticket.
  3. Confirm offered regions vs. legal jurisdictions (separate axes) and AI model provider security/region eligibility.
- **Evidence Pack:** `docs/governance/be-spec-reconciliation.md`, `docs/architecture/ADR-006-sector-pack-registry.md`, `docs/architecture/ADR-007-admin-model-stepup-foureyes.md`, `docs/runbooks/platform-admin-lifecycle.md`, `docs/runbooks/tenant-suspension-and-offboarding.md`, `docs/security/threat-model.md`
- **What It Blocks:** Gate `G9` (Architecture/Security sign-off) and staging ingress configuration.
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need your Architecture and Security review of the `BE-001`–`BE-010` mapping, `ADR-001`–`ADR-007`, admin runbooks, `ADMIN_IP_ALLOWLIST` policy, region/jurisdiction separation, and AI model provider security eligibility. What we need: sign-off or redlines in `open-signoffs.md` (§5, §7, §9). Why it matters: this blocks Gate G9 and final staging security settings. Please reply by [Date]. The evidence is in `docs/governance/be-spec-reconciliation.md` and `docs/architecture/ADR-007-admin-model-stepup-foureyes.md`. We can walk you through it in 20 minutes.

---

## Brief 4 — Product Owner (`G-06` / `G5` / `G-32` / `G9`)
- **Covers `open-signoffs.md`:** Section 0 (#2, #6, #7, #9, #10), Sections 6, 7, 8, 9; `registration-onboarding-decisions.md` (#1, #6)
- **Decisions Needed:**
  1. Choose pilot **sector scope**: Option A (`GENERIC` + `LEGAL` only; preview packs blocked) or Option B (scoped multi-sector pilot with pack reviews).
  2. Confirm **approval-based registration** (`ABATE_SELF_SERVE_SIGNUP=0`) and which sectors are shown on `/request-access` (launched packs only; others as free-text `"tell us your sector"`).
  3. Confirm customer-side pilot pack deliverables (training, onboarding notices) and bootstrap four-eyes policy with Security.
- **Evidence Pack:** `docs/governance/open-signoffs.md` (§6, §8), `docs/governance/sector-neutrality-audit.md`, `docs/governance/registration-onboarding-decisions.md`
- **What It Blocks:** Gate `G5` (Sector readiness) and public `/request-access` form scope.
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need your Product decisions on pilot sector scope (Legal-first vs. scoped multi-sector), approval-based registration (`self_serve_signup` off), and sectors listed on the Request Access form. What we need: selection recorded in `open-signoffs.md` (§6) and `registration-onboarding-decisions.md`. Why it matters: this blocks Gate G5 and finalizing the public intake form. Please reply by [Date]. The evidence is in `docs/governance/open-signoffs.md` (§6) and `docs/governance/registration-onboarding-decisions.md`. We can walk you through it in 20 minutes.

---

## Brief 5 — IT & SRE / Operations Owners (`G-10` / `G-11` / `G7`)
- **Covers `open-signoffs.md`:** Section 0 (#8), Section 4; `staging-decisions.md` (#1–#8); `registration-onboarding-decisions.md` (#5)
- **Decisions Needed:**
  1. Complete the 8-item staging decision sheet: host/cloud & region, domain & TLS, OIDC identity provider, secret manager (`ABATE_SECRETS_FILE`), S3-compatible versioned/WORM storage, PostgreSQL WAL archiving, transactional email provider + SPF/DKIM/DMARC (`ConsoleEmailProvider` is refused in staging), and named access holders.
  2. Confirm support coverage hours and escalation roster (`open-signoffs.md` §4).
  3. Execute `infra/run-staging-evidence.sh` on the fixed staging host once deployed so SLO and PG restore numbers are `FIXED_ENV_MEASURED` (replacing the current `SIMULATED` in-memory rehearsal).
- **Evidence Pack:** `docs/governance/staging-decisions.md`, `docs/deployment.md`, `infra/docker-compose.staging.yml`, `ops/runbooks.md`, `ops/slo-manifest.v1.yaml`
- **What It Blocks:** Staging deployment, real transactional email delivery, and Gate `G7` (Operability).
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need your IT/SRE decisions on the staging environment (host/region, domain/TLS, OIDC provider, secret manager, S3 storage, email provider with SPF/DKIM/DMARC, access holders) and support escalation roster. What we need: completed choices in `docs/governance/staging-decisions.md` and `open-signoffs.md` (§4). Why it matters: staging deployment, real email verification, and Gate G7 cannot start until these are decided. Please reply by [Date]. The evidence is in `docs/governance/staging-decisions.md` and `docs/deployment.md`. We can walk you through it in 20 minutes.

---

## Brief 6 — Leadership / Release Authority (`G-27` / `G10`)
- **Covers `open-signoffs.md`:** Section 0 (#11), Section 5
- **Decision Needed:** Name the Release Authority who is solely authorized to execute `backend/tools/sign-dossier.ts` after all human sign-offs, staging measurements, and independent challenge findings are resolved.
- **Evidence Pack:** `docs/governance/open-signoffs.md` (§5), `evidence/release-dossier.json` (`READY FOR REVIEW`)
- **What It Blocks:** Gate `G10` (Release decision).
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need Leadership to name the Release Authority authorized to sign the release dossier (`sign-dossier.ts`) once staging evidence, the independent challenge, and owner sign-offs are complete. What we need: named Release Authority recorded in `open-signoffs.md` (§5). Why it matters: this blocks Gate G10. Please reply by [Date]. The evidence is in `docs/governance/open-signoffs.md` (§5) and `evidence/release-dossier.json`. We can walk you through it in 20 minutes.

---

## Brief 7 — Independent External Reviewer (`G8`)
- **Covers:** Gate `G8` (`docs/governance/external-challenge-brief.md`, Vectors 1–10)
- **Decision Needed:** Confirm reviewer availability (outside the build team) and target start date for challenging the staging deployment across all 10 vectors, including the new public registration & verification routes (enumeration, rate limits, code brute force, replay, honeypot bypass, `abate_public_intake` insert-only role).
- **Evidence Pack:** `docs/governance/external-challenge-brief.md`
- **What It Blocks:** Gate `G8` (in-house harness does not satisfy `G8`).
- **Ready-to-Send Message:**
  > Hi [Name]. For the Abate pilot we need an independent security/privacy challenge outside the build team against our staging deployment, covering tenant isolation, privacy reconstruction, AI boundaries, admin governance, and the new public registration/verification routes. What we need: confirmation of availability and a start date, followed by your report at `evidence/external-challenge-report.json`. Why it matters: Gate G8 requires an independent challenge report before pilot release. Please reply by [Date]. The brief is in `docs/governance/external-challenge-brief.md`. We can walk you through it in 20 minutes.
