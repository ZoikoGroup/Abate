# Zoiko Abate — Step 1 Data & Invariant Checks (`docs/data-check.md`)

- **Verification Date:** 2026-12-30
- **Runtime Mode:** Pure TypeScript measurement unit check + backend verification suites (`memDb`, `ABATE_REQUIRE_PG=0`; live PostgreSQL 16.2 parity runs in `.github/workflows/ci.yml`).

---

## 1. Core Data & Invariant Checks

| Check | Expected | Actual Observed Value | Status | Proof / Source |
| :--- | :--- | :--- | :---: | :--- |
| **Intervals `09:00–11:00`, `10:00–12:00`, `18:00–19:00` with schedule `09:00–17:00`** | `240` minutes total, `60` outside, `25%` | `{"quality":"VALID","value":25,"totalWorkMinutes":240,"outsideScheduleMinutes":60}` | **PASS** | `boundaryIntrusionShare()` in `backend/src/domains/measure/boundary-intrusion.ts` |
| **No work recorded** | `NOT_APPLICABLE`, never `0%` | `{"quality":"NOT_APPLICABLE","value":null,"totalWorkMinutes":0,"outsideScheduleMinutes":0}` | **PASS** | `boundaryIntrusionShare([], schedule)` in `backend/src/domains/measure/boundary-intrusion.ts` |
| **9 contributors** | Not available on screen, API, CSV and AI | `UNAVAILABLE` / `NOT_AVAILABLE` across query, fetch, CSV export, and AI retrieval (exact count never exposed) | **PASS** | `test-privacy` (`11/11 PASS`) in `backend/tools/test-reconstruction.ts` |
| **10 contributors** | Released only if overlap and residual checks also pass | `RELEASED` when overlap/residual pass; suppressed when symmetric difference `< 5` | **PASS** | `test-privacy` (`11/11 PASS`) in `backend/tools/test-reconstruction.ts` |
| **Parent group of 14 and child group of 10** | Second request refused | Second request suppressed (`residual = 4 < 5`) | **PASS** | `test-privacy` (`11/11 PASS`) in `backend/tools/test-reconstruction.ts` |
| **Same batch sent twice** | No extra minutes | Idempotent replay returns original `ingest_receipt`; `work_fact_revision` unique key prevents duplicate minutes | **PASS** | `test-ingest` (`9/9 PASS`) in `backend/tools/test-phase2-ingestion.ts` |
| **Source stops sending** | `STALE`, never zero or improved | Connection health transitions to `STALE` after `> 3 * expected_cadence_seconds`; downstream quality reports `STALE` | **PASS** | `test-ingest` (`9/9 PASS`) in `backend/tools/test-phase2-ingestion.ts` |
| **Payload with a forbidden field** | Rejected and found nowhere in the database or logs | Zod `.strict()` rejects item before persistence; `0` decoy matches in DB, receipts, logs, error tracker, or object store | **PASS** | `test-ingest` (`9/9 PASS`) & `test-minimization` |
| **Tenant A requests Tenant B data** | Same `NOT_FOUND` response as a missing record | HTTP `404 NOT_FOUND` (and `0` rows under RLS); identical shape to nonexistent ID | **PASS** | `test-boundaries` (`58/58 PASS`) in `backend/tools/test-boundaries.ts` |
| **Approval of version 4, then a material edit** | Version 4 approval no longer works | Material edit increments `version` (`4 -> 5`), resets state, and blocks `control.start` / `If-Match: 4` with `409 CONFLICT` | **PASS** | `test-control` (`12/12 PASS`) in `backend/tools/test-phase4-control.ts` |
| **Better performance while a control is overdue** | Hazard stays open | Outcome write, event replay, AI proposal, and direct Plane B role write leave `hazard.disposition = 'OPEN'` | **PASS** | `test-planes` (`11/11 PASS`) in `backend/tools/test-phase7-planes.ts` |

---

## 2. Demo Data & Date Consistency Check
- **Mockup observation (`Last 28 days` vs Oct/Nov 2026 units):** In the current codebase, `CohortAnalyticsTab.tsx` and `OutcomesAiChangeTab.tsx` were already updated (Stage 5 / Stage 9) to compute rolling 28-day / 35-day windows dynamically from `new Date()` rather than hardcoded `2026-01-05`..`2026-02-01` or `2026-03-02`..`2026-03-30` dates.
- **Remaining static sample dates:** Only the offline sample bundle in `AuditVerifierTab.tsx` (`cutoff: "2026-11-14T00:00:00.000Z"`) and fallback display string in `HazardControlTab.tsx` (`"2026-01-01T00:00:00.000Z"`) use fixed ISO strings for deterministic sample verification.
