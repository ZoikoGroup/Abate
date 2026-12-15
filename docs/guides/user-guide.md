# Zoiko Abate — User Guide (Pilot)

> **Core Philosophy:** *Change the work. Not the worker.*

Zoiko Abate is organizational work-design and psychosocial-risk governance infrastructure. It measures structural work patterns at the **cohort level**, never at the individual level.

---

## 1. Two Separated Value Planes

| Plane | Name | Purpose | Authority Rule |
| :--- | :--- | :--- | :--- |
| **Plane A** | Risk Assurance | Privacy-safe cohort releases, hazards, root causes, controls, approvals, verification, retention, and evidence packages. | Authoritative risk & governance workflow. |
| **Plane B** | Work-Design Outcomes | Optional work-design outcome evaluations and AI-change assessments (disabled by default). | Can **never** close, downgrade, or alter a Plane A hazard or control. |

---

## 2. Understanding Privacy Releases & Suppression
- **Release**: An immutable cohort measurement snapshot emitted only after passing the minimum cohort floor (`n >= 10`), complement check, and dominance rule.
- **Suppressed (`UNAVAILABLE`)**: Returned uniformly whenever a selection fails privacy checks. Suppressed views never reveal underlying counts or partial values.
- **What We Never Collect**: Message or email content, keystrokes, screenshots, browser URLs, active window titles, sentiment scores, individual rankings, or clinical/medical data. See **Help, Glossary & API Docs** (`/app/help`) inside the app for the full list.

---

## 3. Core Plane A Workflow (`DETECT -> ATTRIBUTE -> CONTROL -> VERIFY`)
1. **Cohort Analytics & Privacy**: Query a released cohort metric and review any suppression or stale-data notices.
2. **Hazards & Controls**: Register a hazard referencing an explicit Release ID, propose and review structural organizational causes, create a control draft, obtain independent approval (separation of duties prevents self-approval), record implementation, pin a verification plan, and conclude verification.
3. **Audit Verifier & Merkle**: Issue, verify, and download short-lived signed evidence packages. Run `npx tsx backend/tools/verify-evidence.ts <bundle.json>` offline to independently verify SHA-256 hashes and Merkle inclusion proofs.
4. **Bounded AI Assistance (Optional)**: AI outputs are always labeled **Proposed (Not accepted)**, cite retrieved released items only, and never execute changes automatically. If AI is disabled via kill switch or quota, the full manual workflow remains available.

---

## 4. Notifications & Preferences
- Open the **Notification Centre** (bell icon in the top bar) to view operational alerts (`APPROVAL_REQUESTED`, `CONTROL_OVERDUE`, `CONNECTOR_STALE`, `JOB_FAILED`).
- Notifications contain IDs and deep links only — never personal data or below-floor counts.
- Switch to the **Preferences** tab inside the Notification Centre to toggle each event type on or off.
