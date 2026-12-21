# Zoiko Abate — Tenant Admin Guide (Pilot)

The **Tenant Admin** workspace (`/app/settings/users`) is strictly isolated to your own organization via PostgreSQL Forced Row-Level Security (`abate_app`). Platform staff cannot impersonate your users or read your business records.

---

## 1. Access & MFA Requirements
- Outside local/test environments, every `/api/v2/tenant-admin/*` route requires an OIDC session or Bearer token carrying a verified MFA claim (`amr` / `acr`).
- Separation of duties: An `EMPLOYER_ADMIN` manages users, effective-dated roles, invitations, and settings, but cannot self-assign `APPROVER` or `RISK_OWNER` or approve controls by virtue of the admin role alone.

---

## 2. Managing People, Roles & OIDC Invitations
1. **Users & Roles**: Assign effective-dated memberships (`valid_from`, optional `valid_to`), inspect active approval authority, deactivate accounts, or force-revoke all active server sessions (`POST /api/v2/tenant-admin/users/:id/revoke-sessions`).
2. **Invitations & Delivery Status**:
   - Create single-use signed invitations bound to the invitee's work email and target role.
   - Track delivery status directly in the Invitations table: `PENDING`, `SENT`, `DELIVERED`, `BOUNCED`, `FAILED`, or `SUPPRESSED`.
   - Hard bounces received via `POST /api/v2/webhooks/email-events` automatically record the hashed email in `email_suppression` (zero raw email stored) and display the sanitized bounce reason.
   - Resending an invitation cancels the previous single-use link immediately.

---

## 3. Display Time Zone (`en-GB`)
- Open **Tenant Admin -> Account & Sessions** to configure your tenant's IANA display time zone (default: `Europe/London`).
- All workspace timestamps render in `en-GB` format with the active zone name (`GMT`, `BST`, `UTC`, etc.).
- Every time zone change is idempotent and recorded in your immutable `audit_event` log (`PUT /api/v2/tenant-admin/settings/timezone`).

---

## 4. Own Audit Trail, Notifications & Signed Data Exports
- Use **Append-Only Audit Trail** (`/app/settings/audit-log`) to filter by `command`, `actor`, `result`, and date range (`from` / `to`) with cursor pagination.
- Click **Export Signed Audit Bundle** (immediate) or **Queue Async Export Job** (`202 Accepted` background job processed by `abate_worker`, tracked in the **Tenant Data Export Jobs** table) — or **Download Signed** on any stored package in **Audit Verifier & Merkle** — to generate a content-addressed, Merkle-verified `abate.evidence.v1` JSON bundle and download it via a short-lived HMAC-signed link (300s TTL, bound to your tenant).
- Foreign tenants attempting to mint or open another tenant's export link are refused fail-closed (`403`/`404`).
- Open the **Notifications** bell in the top bar to review privacy-safe operational alerts (`APPROVAL_REQUESTED`, `CONTROL_OVERDUE`, `CONNECTOR_STALE`, `JOB_FAILED` — IDs and deep-links only, zero employee PII) and manage your per-event in-app preferences.

---

## 5. Retention, Legal Holds & Rights Requests
- Configure retention classes within your bound jurisdiction pack's approved floor and ceiling (no universal retention duration is invented by the platform).
- Place scoped **Legal Holds** with authority, reason, and review date to protect identified records from scheduled retention purges.
- Execute **Rights Requests** (erasure) via lifecycle commands; hard deletions write content-free cryptographic tombstones so deleted data cannot resurrect after backup restores.
