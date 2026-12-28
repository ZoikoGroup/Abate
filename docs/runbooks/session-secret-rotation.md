# Secret & Session Key Rotation Runbook

Architecture Reference: Zoiko Abate Engineering Playbook (`ZAB-ENG-001 v1.0`, Phase 1 & Phase 3) & Gate `G6` (`G-09`).

## Scope & Zero-Downtime Rotation Rules

All secrets MUST reside in the staging/production secret manager (never in Git, container images, or logs). Rehearse every rotation with `npm --prefix backend run rehearse:key-rotation`.

| Secret | Rotation Window | Zero-Downtime Procedure |
|---|---|---|
| `PSEUDONYM_SECRET` + `PSEUDONYM_KEY_VERSION` | 90 days (or on incident) | 1. Move current secret to `PSEUDONYM_SECRET_PREVIOUS` and current version (e.g. `v1`) to `PSEUDONYM_KEY_VERSION_PREVIOUS`.<br>2. Set new 32+ byte secret in `PSEUDONYM_SECRET` and increment `PSEUDONYM_KEY_VERSION` (`v2`).<br>3. Roll backend & worker replicas. Dual-read in `deriveAllPseudonymsForSubject()` matches `v2`, `v1`, and pre-change unversioned `v1` rows across both cohort analytics and GDPR Art 17 erasure.<br>4. After retention window expires, remove `PSEUDONYM_SECRET_PREVIOUS`. |
| `AUTH_SECRET` (session cookie signing) | 90 days (or on incident) | 1. Rotate `AUTH_SECRET` in secret manager and restart API replicas.<br>2. Existing `abate_session` cookies are invalidated immediately; active users re-authenticate cleanly via OIDC (`GET /api/v2/auth/oidc/config` → PKCE exchange).<br>3. Run `token_and_session_cleanup` scheduled job to prune expired `auth_session` rows. |
| `SUPPORT_AUTH_SECRET` | 90 days | Rotate in secret manager; platform support operators re-authenticate via OIDC with MFA step-up (`ADR-009`). |
| `ACTION_GRANT_SECRET` | 90 days | Rotate in secret manager; short-lived action grants expire within minutes; any in-flight action attempts re-mint grants on retry. |
| `EMAIL_WEBHOOK_SECRET` | 180 days | Coordinate dual-secret cutover window with transactional email provider; `email_webhook_replay` (`0110_email_webhook_replay.sql`) continues blocking replays across restarts. |
| Connector signing credentials | 90 days | Call `POST /api/v2/connections/:id/rotate-credentials`, distribute the returned `newCredential` to the connector secret store, and verify the 16-char SHA-256 `keyFingerprint` in the tenant audit log. |
