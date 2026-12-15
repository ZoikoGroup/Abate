# Zoiko Abate — Customer Security Overview & Support Model

---

## 1. Architectural Security Boundaries

| Control | Enforcement Layer |
| :--- | :--- |
| **Multi-Tenant Isolation** | PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY` on every tenant table under non-superuser, `NOBYPASSRLS` runtime roles (`abate_app`, `abate_worker`, etc.). Foreign tenant IDs return identical `404 NOT_FOUND` to nonexistent IDs. |
| **Two-Plane Authority Separation** | Plane B (`abate_performance`) has zero write grants on Plane A assurance tables plus a database trigger guard refusing non-Plane-A mutations to `hazard.disposition`. |
| **Privacy Engine & Suppression** | Protected measurement tables (`metric_snapshot`, `disclosure_ledger`, `identity_map`) are revoked from `abate_app`. Releases enforce minimum cohort floor (`n >= 10`), complement, and dominance rules; failures return uniform `UNAVAILABLE` with no hidden counts. |
| **Authentication & Sessions** | Asymmetric OIDC JWT/JWKS/PKCE with HttpOnly session cookies, CSRF double-submit tokens, server-side session revocation, MFA enforcement on admin routes, and dev token routes returning `404` outside local/test. |
| **Audit & Evidence Integrity** | Append-only `audit_event` (`REVOKE UPDATE, DELETE` from `abate_app`), content-addressed SHA-256 evidence artifacts, Merkle inclusion proofs, standalone offline CLI verifier (`verify-evidence.ts`), and short-lived HMAC-signed download links. |
| **Strict HTTP & Content Hygiene** | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `script-src 'self'` CSP, SSRF outbound guard, and zero tracking pixels or tokens in email links. |

---

## 2. What Zoiko Abate Never Collects
- Communication content (Slack/Teams messages, email subjects/bodies, meeting titles, attachments).
- Surveillance telemetry (keystrokes, screenshots, webcam feeds, mouse activity, browser URLs, window titles).
- Individual scores, employee rankings, sentiment analysis, or clinical/medical records.

---

## 3. Support & Incident Model (B8 Safe Diagnostics)
- **Diagnostic Receipts**: Customers can generate a content-free, tenant-scoped signed diagnostic receipt (`POST /api/v2/support/diagnostic-receipts`) and share only the receipt + `Request ID` with support.
- **No Raw Payload Leakage**: Structured error responses return `{ code, message, requestId }` only; internal errors are logged as cryptographic fingerprints without echoing user input or stack traces.
- **Kill Switches**: Independent operational kill switches (`use_case:<key>`, `model:<ref>`, `provider:<name>`, `tool:<name>`, `all_ai`, `pack:<key>`) allow immediate containment while preserving manual risk-control workflows.
- **Escalation Routes**: Operational alerts route via Alertmanager to dedicated on-call queues (`oncall-platform-sre`, `oncall-privacy-engine`, `oncall-outbox-worker`, `oncall-ai-cost`) with full incident drill procedures in [ops/runbooks.md](file:///c:/Users/aparaziitha%20nitta/Abate/ops/runbooks.md).
