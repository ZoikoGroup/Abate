# Open Governance Sign-Off Records & Request Tracker

This ledger records human governance approvals required before **Stage C (Independent Challenge)** sign-off and **Stage D (Pilot Readiness)**. Automated agents MUST NOT fill in approver names, signatures, decisions, or approval dates.

---

## 0. Master Sign-Off Request Tracker (All Pending Human Decisions)

| # | Decision / Sign-Off Request | Gap / Ref | Owner Role | Named Owner | Request Sent | Target Due Date | Status |
| :---: | :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| 1 | **Privacy Method** (deterministic suppression only vs. calibrated noise) | `G-03` / `G3` / `ADR-002` | Privacy Owner | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 2 | **Sector Scope for Pilot** (single-sector launch vs. scoped multi-sector) | `G-06` / `G5` / `ADR-006` | Product Owner | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 3 | **BE-001–010 Spec Reconciliation & ADR-001–005 Review** | `G-04` / `G9` | Architecture Owner | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 4 | **External / Regulatory Wording Review** | `G-07` / `G9` / `P0 claim` | Qualified Reviewer | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 5 | **Jurisdiction Retention Durations** (replacing `90`/`730` placeholders) | `G-07` / `G-21` / `G9` | Data & Governance Owners | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 6 | **Jurisdiction & Sector Pack Content Review** | `G-29` / `G9` | Accountable Reviewer per Pack | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 7 | **AI Model Provider Terms & Region Eligibility** | `G-30` / `G9` | Product + Governance Counsel | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 8 | **Support Coverage, Escalation & Fixed Staging SLO/Restore Sign-Off** | `G-10` / `G-11` / `G7` | Operations / SRE Owner | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 9 | **Customer-Side Pilot Pack** (processing scope, notices, DPIA support, training) | `G-32` / `G9` | Product + Governance Owners | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 10 | **Four-Tier Admin Model, DPO Principal Masking & `ADMIN_IP_ALLOWLIST`** | `ADR-007` / `0094` | Security Owner + DPO | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |
| 11 | **Named Release Authority & Final Pilot Release Decision (`sign-dossier`)** | `G-27` / `G10` | Named Release Authority | `_______________________` | `YYYY-MM-DD` | `YYYY-MM-DD` | `PENDING` |

---

## 1. Privacy Method Decision (Laplace Noise vs. Deterministic Suppression — `G-03`)
- **Reference**: `ADR-002`, `backend/src/domains/privacy/compile-release.ts`
- **Current Implementation**: Deterministic floor `n >= 10`, Class B min window `28` days, symmetric difference `>= 5`, parent/child residual `>= 5`, zero noise injection.
- **Required Decision**:
  - [ ] Approve deterministic suppression gates (`10 / 28d / 5 / 5`) without noise (prohibiting `"differential privacy"` terminology in all UI/docs/contracts).
  - [ ] Request calibrated Laplace/Gaussian mechanism (`epsilon`, `delta`, bounded sensitivity, deterministic test tolerances).
- **Privacy Owner Name**: `_______________________`
- **Decision & Rationale**: `_______________________`
- **Date**: `YYYY-MM-DD`

---

## 2. Regulatory Wording & Sector Pack Review (`G-07`, `G-29`)
- **Reference**: `ADR-004`, `docs/governance/sector-regulations-review-pack.md`, `backend/src/domains/sector-legal/`, `frontend/src/components/`
- **Scope Under Review**:
  1. `"SRA-aligned"` workplace control framing (no certification or regulatory-status overclaims).
  2. UK Legal Pack (`legal-uk-sra`, `sector-legal`) demand windows (`TRIAL_PREP`, `TRIAL`, `CLOSING`, `FILING_DEADLINE`) and forbidden work-product controls.
  3. External customer/regulatory marketing & demo text accuracy.
- **Reviewer Name & Role**: `_______________________`
- **Status**: `PENDING_REVIEW`
- **Conditions / Redlines**: `_______________________`
- **Date**: `YYYY-MM-DD`

---

## 3. Jurisdiction Retention Durations & Owner Registry (`G-07`, `G-21`, `G-29`)
- **Reference**: `backend/src/contracts/retention.ts`, `backend/src/fixtures/seed.ts`
- **Current Synthetic Defaults**: `WORK_FACT` floor `90` days / ceiling `730` days (`SYNTHETIC-FIXTURE`).

| Pack Key | Data Category | Approved Floor (Days) | Approved Ceiling (Days) | Statutory Citation | Accountable Owner | Status |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `legal-uk-sra` | `WORK_FACT` | `TBD` (synthetic: `90`) | `TBD` (synthetic: `730`) | `TBD (replaces SYNTHETIC-FIXTURE)` | `TBD (Governance & DPO Lead)` | `PENDING` |
| `legal-uk-bar` | `WORK_FACT` | `TBD` | `TBD` | `TBD` | `TBD (Governance & DPO Lead)` | `PENDING` |
| Customer custom packs | `WORK_FACT` | `TBD` | `TBD` | Tenant DPA | Customer Data Controller | `PENDING` |

---

## 4. Phase 8 Measured SLO, Backup/Restore & Support Coverage (`G-10`, `G-11`, `G7`)
- **Reference**: `ops/slo-manifest.v1.yaml` (`PENDING_MEASURED_EVIDENCE`), `ops/runbooks.md`, `backend/tools/test-load.ts`, `backend/tools/measure-pg-restore.ts`
- **Evidence Artifacts Required (from Fixed Staging Host via `infra/run-staging-evidence.sh`)**:
  - `evidence/slo-benchmark-report.json` with `evidenceClassification: "FIXED_ENV_MEASURED"`
  - `evidence/pg-restore-measurement.json` with `evidenceClassification: "FIXED_ENV_MEASURED"` (`resurrectedRecords === 0`)
- **Measured Read p95 / Target (`<= 500ms`)**: `TBD`
- **Measured Write p95 / Target (`<= 800ms`)**: `TBD`
- **Measured Release p95 / Target (`<= 1500ms`)**: `TBD`
- **Measured PG Restore + Reconciliation RTO / Target (`<= 4h`)**: `TBD`
- **Support Coverage Hours & Escalation Roster**: `_______________________`
- **SRE / Operations Owner Sign-Off**: `_______________________` | **Date**: `YYYY-MM-DD`

---

## 5. BE-001–BE-010 Spec Reconciliation & Named Release Authority (`G-04`, `G-27`, `G10`)
- **Reference**: `docs/governance/be-spec-reconciliation.md` (`DRAFT`), `docs/architecture/ADR-001` through `ADR-005` (`DRAFT`)
- **BE-001–010 Spec Holder Name**: `_______________________` | **Date**: `YYYY-MM-DD`
- **Status**: `DRAFT — PENDING HUMAN REVIEW` (confirm acceptance or file redlines against `CR-01`–`CR-05`)
- **Confirmed Named Release Authority (authorized to run `sign-dossier.ts`)**: `_______________________` | **Date Confirmed**: `YYYY-MM-DD`

---

## 6. Sector Scope Decision (`G-06` / `G5`)
- **Reference**: `docs/architecture/ADR-006-sector-pack-registry.md`, `docs/governance/sector-neutrality-audit.md`, `docs/governance/sector-regulations-review-pack.md`
- **Current Implementation**: Neutral baseline core (`GENERIC`) + launched UK Legal pack (`LEGAL`); `HEALTHCARE`, `ACCOUNTING`, `SOFTWARE_IT`, and `FINANCE` are locked in `PREVIEW` (disabled in UI, refused `403` in API).
- **Required Decision**:
  - [ ] Option A: **Legal-first launch** (`GENERIC` + `LEGAL` only; preview packs stay blocked and unadvertised until individually reviewed).
  - [ ] Option B: **Scoped multi-sector pilot** (specify exact sector packs and complete pack-specific reviews prior to enabling).
- **Product Owner Name**: `_______________________`
- **Decision & Rationale**: `_______________________`
- **Date**: `YYYY-MM-DD`

---

## 7. AI Model Provider Terms & Region Eligibility (`G-30` / `G9`)
- **Reference**: `backend/tools/test-ai-evals.ts` (`100%` pass on `explain_release`, `draft_cause`, `draft_control`; `0` safety failures), `backend/src/domains/ai/`
- **Required Approvals**:
  - Approved model provider & API tier (zero-training / DPA terms verified): `_______________________`
  - Approved inference region(s) (matching tenant data residency): `_______________________`
  - Product & Governance Counsel Sign-Off: `_______________________` | **Date**: `YYYY-MM-DD`

---

## 8. Customer-Side Pilot Readiness Items (`G-32` / `G9`)
- **Reference**: `docs/governance/customer-pilot-facts-pack.md` (technical facts supplied by engineering)
- **Required Non-Engineering Deliverables**:
  - [ ] Customer processing scope & DPA addendum finalized
  - [ ] Workforce consultation / transparency notices approved
  - [ ] DPIA support pack delivered to design partner
  - [ ] Pilot operator & Tenant Admin training delivered
- **Product & Governance Owner Name**: `_______________________` | **Date**: `YYYY-MM-DD`

---

## 9. Four-Tier Admin Governance, DPO Principal Masking & `ADMIN_IP_ALLOWLIST` (`ADR-007` / `0094`)
- **Reference**: `docs/architecture/ADR-007-admin-model-stepup-foureyes.md` (`DRAFT`), `docs/runbooks/platform-admin-lifecycle.md` (`DRAFT`), `docs/runbooks/tenant-suspension-and-offboarding.md` (`DRAFT`)
- **Required Decisions**:
  - [ ] Security Owner approves `ADR-007` and both `DRAFT` admin runbooks
  - [ ] Security Owner confirms whether `ADMIN_IP_ALLOWLIST` is mandatory for staging and pilot admin ingress
  - [ ] DPO approves pseudonymous/masked cross-tenant admin principal views (`GET /api/v2/admin/tenants/:tenantId/principals`, zero unmasked path, every view audited)
  - [ ] Product / Security Owner decides whether initial `EMPLOYER_ADMIN` bootstrap requires four-eyes + customer ticket
- **Security Owner Name**: `_______________________` | **Date**: `YYYY-MM-DD`
- **DPO Name**: `_______________________` | **Date**: `YYYY-MM-DD`
