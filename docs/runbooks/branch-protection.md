# Branch Protection & Required CI Checks (`main`)

Architecture Reference: Zoiko Abate Engineering Playbook (`ZAB-ENG-001 v1.0`, Phase 0 Foundation) & Gate `G1` / `G6`.

## Required GitHub Repository Settings for `main`

Configure under **GitHub → Settings → Branches → Branch protection rules (`main`)**:

1. **Require a pull request before merging**
   - Required approving reviews: **1** (minimum)
   - Dismiss stale pull request approvals when new commits are pushed: **Enabled**
   - Require review from Code Owners (`.github/CODEOWNERS`): **Enabled**
   - Require approval of the most recent reviewable push: **Enabled**
2. **Require status checks to pass before merging**
   - Require branches to be up to date before merging (strict): **Enabled**
   - Required status check contexts (from `.github/workflows/ci.yml`):
     - `PostgreSQL Parity, Constitutional Gates & Frontend Build` (`verify` — includes live PostgreSQL 16.2 RLS/role audit, Gitleaks secret scan, Trivy image scan, per-use-case AI eval gate, OpenAPI drift check, and wording/boundary lints)
     - `Browser E2E & WCAG 2.1 AA Accessibility (Playwright + Axe on Live PostgreSQL)` (`e2e-a11y`)
3. **Restrict direct pushes & history rewrites**
   - Do not allow bypassing the above settings (including administrators): **Enabled**
   - Allow force pushes: **Disabled**
   - Allow deletions: **Disabled**

## Container Image Pinning Policy

- All runtime container base images in `backend/Dockerfile`, `frontend/Dockerfile`, and `docker-compose.yml` (`objectstore`) are pinned by immutable SHA-256 digest (`@sha256:...`).
- Trivy (`CRITICAL,HIGH`, `--ignore-unfixed --exit-code 1`) and Gitleaks (`--no-banner --redact`) run as blocking steps inside the required `verify` CI job on every PR to `main`.
