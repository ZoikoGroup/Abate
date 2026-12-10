#!/usr/bin/env bash
# infra/run-staging-evidence.sh
# One-command fixed-environment evidence runner for Completion Plan Wave 7 / Phase C (G7).
#
# Usage:
#   ABATE_MEASURED_ENV="staging-eu-west-2-c6i.xlarge" \
#   ABATE_ISOLATED_STAGING_WINDOW=1 \
#   ABATE_DRILL_OPERATOR="Real Operator Name" \
#   ABATE_INCIDENT_LEAD="Real Incident Lead Name" \
#   DATABASE_URL_MIGRATOR="postgres://abate_migrator:...@localhost:5432/abate" \
#   DATABASE_URL_APP="postgres://abate_app:...@localhost:5432/abate" \
#   DATABASE_URL_WORKER="postgres://abate_worker:...@localhost:5432/abate" \
#   DATABASE_URL_PLATFORM_ADMIN="postgres://abate_platform_admin:...@localhost:5432/abate" \
#   DATABASE_URL_PUBLIC_INTAKE="postgres://abate_public_intake:...@localhost:5432/abate" \
#   STAGING_BASE_URL="https://staging.abate.example" \
#   ./infra/run-staging-evidence.sh

set -euo pipefail

if [[ -z "${ABATE_MEASURED_ENV:-}" ]]; then
  echo "ERROR: Set ABATE_MEASURED_ENV=<fixed-staging-host-label> before running measured evidence." >&2
  exit 1
fi

if [[ "${APP_ENV:-}" == "production" ]]; then
  echo "ERROR: Refusing to run synthetic staging evidence harness against APP_ENV=production." >&2
  exit 1
fi

if [[ "${ABATE_ISOLATED_STAGING_WINDOW:-}" != "1" ]]; then
  echo "ERROR: Set ABATE_ISOLATED_STAGING_WINDOW=1 to confirm this staging host serves ZERO live or customer traffic during the synthetic benchmark window." >&2
  echo "       Steps 4-9 run synthetic fixtures in process-scoped subshells (APP_ENV=test, ABATE_DISABLE_DEV_TOKEN=0) while the staging service itself stays hardened." >&2
  exit 1
fi

DRILL_OPERATOR="${ABATE_DRILL_OPERATOR:-}"
INCIDENT_LEAD="${ABATE_INCIDENT_LEAD:-${ABATE_DRILL_LEAD:-}}"
PLACEHOLDER_RE='^(|auto|ci|bot|system|agent|unspecified|your name|<real name>|staging-sre-operator|staging-incident-lead|ops-killswitch-drill|incident\.lead\.sre)$'

if [[ "${#DRILL_OPERATOR}" -lt 3 ]] || [[ "${DRILL_OPERATOR,,}" =~ ${PLACEHOLDER_RE} ]]; then
  echo 'ERROR: Set ABATE_DRILL_OPERATOR="<real human operator name>" (placeholder/bot names are refused).' >&2
  exit 1
fi

if [[ "${#INCIDENT_LEAD}" -lt 3 ]] || [[ "${INCIDENT_LEAD,,}" =~ ${PLACEHOLDER_RE} ]]; then
  echo 'ERROR: Set ABATE_INCIDENT_LEAD="<real human incident lead name>" (placeholder/bot names are refused).' >&2
  exit 1
fi

export ABATE_REQUIRE_PG="1"
WINDOW_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
COMMIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"

echo "=== Zoiko Abate Fixed-Environment Staging Evidence Run (${ABATE_MEASURED_ENV}, commit ${COMMIT_SHA}) ==="

echo "[1/11] Pre-run hardened staging pre-flight check (APP_ENV=${APP_ENV:-staging}, OIDC/secrets, 10 non-superuser pools incl. abate_public_intake, WAL/PITR, S3 versioning & integrity)..."
npm --prefix backend run preflight:staging

echo "[2/11] Running clean/forward SQL migrations..."
npm --prefix backend run migrate

echo "[3/11] Running PostgreSQL catalog audit (docs/db-audit.sql -> evidence/db-audit-report.json)..."
npm --prefix backend run db:audit -- --require-live

# Steps 4-9 exercise synthetic fixtures (ABATE-GOLDEN-01 & manifest-scale 400k rows) against the
# dedicated staging benchmark DB on the fixed staging host while ABATE_ISOLATED_STAGING_WINDOW=1
# confirms zero live/customer traffic. Scoped APP_ENV=test applies ONLY to these CLI subshells
# while preserving ABATE_MEASURED_ENV, ABATE_REQUIRE_PG=1, OBJECT_STORE_MODE=s3, and all 9 PG pools.
HARNESS_ENV=(env APP_ENV=test ABATE_DISABLE_DEV_TOKEN=0 ABATE_REQUIRE_PG=1)

echo "[4/11] Running live PostgreSQL role, trigger, parity, property, 4-tier admin & registration/onboarding suites..."
"${HARNESS_ENV[@]}" npm --prefix backend run test-pg-parity -- --require-live
"${HARNESS_ENV[@]}" npm --prefix backend run test-super-admin
"${HARNESS_ENV[@]}" npm --prefix backend run test-admin-matrix
"${HARNESS_ENV[@]}" npm --prefix backend run test-auth-lifecycle
"${HARNESS_ENV[@]}" npm --prefix backend run test-registration-onboarding
"${HARNESS_ENV[@]}" npm --prefix backend run test-properties

echo "[5/11] Running manifest-scale HTTP/TCP load benchmark (20 tenants, 1,500 principals, 400k facts, 150 concurrency)..."
"${HARNESS_ENV[@]}" npm --prefix backend run test-load:manifest

echo "[6/11] Running pilot-scale hot-path EXPLAIN index verification (post-400k seed -> evidence/explain-plans-report.json)..."
"${HARNESS_ENV[@]}" npm --prefix backend run test-explain -- --require-live

echo "[7/11] Running timed PostgreSQL backup/restore + live reconciliation (tombstones, packs, outbox, UNKNOWN_OUTCOME, S3 hashes)..."
"${HARNESS_ENV[@]}" npm --prefix backend run measure-restore

echo "[8/11] Verifying WAL archiving & PITR readiness..."
npm --prefix backend run rehearse:pitr -- --require-live

echo "[9/11] Running key-rotation rehearsal, 5-kill-switch drill & live incident exercise..."
"${HARNESS_ENV[@]}" npm --prefix backend run rehearse:key-rotation
"${HARNESS_ENV[@]}" npm --prefix backend run drill-kill-switches -- --operator="${DRILL_OPERATOR}"
"${HARNESS_ENV[@]}" npm --prefix backend run drill:incident -- --lead="${INCIDENT_LEAD}"

echo "[10/11] Post-run hardened staging pre-flight & optional live URL smoke verification (proving APP_ENV=${APP_ENV:-staging} & dev tokens OFF remain enforced)..."
npm --prefix backend run preflight:staging
if [[ -n "${STAGING_BASE_URL:-}" ]]; then
  SMOKE_EXPECT_HARDENED=1 BASE_URL="${STAGING_BASE_URL}" npm --prefix backend run smoke
fi

WINDOW_COMPLETED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
mkdir -p evidence
ABATE_ATT_ENV="${ABATE_MEASURED_ENV}" \
ABATE_ATT_SHA="${COMMIT_SHA}" \
ABATE_ATT_OPERATOR="${DRILL_OPERATOR}" \
ABATE_ATT_LEAD="${INCIDENT_LEAD}" \
ABATE_ATT_START="${WINDOW_STARTED_AT}" \
ABATE_ATT_END="${WINDOW_COMPLETED_AT}" \
node -e '
const fs = require("node:fs");
const payload = {
  schema: "abate.staging-window-attestation.v1",
  environmentLabel: process.env.ABATE_ATT_ENV,
  commitSha: process.env.ABATE_ATT_SHA,
  operator: process.env.ABATE_ATT_OPERATOR,
  incidentLead: process.env.ABATE_ATT_LEAD,
  isolatedTrafficConfirmed: true,
  windowStartedAt: process.env.ABATE_ATT_START,
  windowCompletedAt: process.env.ABATE_ATT_END,
  preRunHardenedPreflightPassed: true,
  postRunHardenedPreflightPassed: true,
  scopedHarnessEnvNote: "Steps 4-9 ran synthetic fixtures inside isolated CLI subshells with process-scoped APP_ENV=test and ABATE_DISABLE_DEV_TOKEN=0 while the staging host served zero live/customer traffic. Both pre-run and post-run preflight:staging checks confirmed hardened APP_ENV=staging with dev tokens disabled."
};
fs.writeFileSync("evidence/staging-window-attestation.json", JSON.stringify(payload, null, 2) + "\n", "utf8");
'
echo "  [REPORT] Wrote staging isolation window attestation -> evidence/staging-window-attestation.json"

echo "[11/11] Generating SBOM & assembling Release Evidence Dossier (READY FOR REVIEW)..."
if [[ -z "${ABATE_IMAGE_DIGESTS:-}" ]] && command -v docker >/dev/null 2>&1; then
  BE_IMG_ID="$(docker image inspect --format='{{.Id}}' abate-backend:staging 2>/dev/null || docker image inspect --format='{{.Id}}' abate-backend:ci 2>/dev/null || docker image inspect --format='{{.Id}}' abate-backend:latest 2>/dev/null || true)"
  FE_IMG_ID="$(docker image inspect --format='{{.Id}}' abate-frontend:staging 2>/dev/null || docker image inspect --format='{{.Id}}' abate-frontend:ci 2>/dev/null || docker image inspect --format='{{.Id}}' abate-frontend:latest 2>/dev/null || true)"
  if [[ -n "${BE_IMG_ID}" && -n "${FE_IMG_ID}" ]]; then
    export ABATE_IMAGE_DIGESTS="{\"backend\":\"${BE_IMG_ID}\",\"frontend\":\"${FE_IMG_ID}\"}"
    echo "  [INFO] Auto-bound ABATE_IMAGE_DIGESTS from local Docker images."
  else
    echo "  [WARN] ABATE_IMAGE_DIGESTS not set and local abate-backend/abate-frontend images not found; set ABATE_IMAGE_DIGESTS before final build-dossier and sign-dossier." >&2
  fi
fi
npm --prefix backend run generate:sbom
"${HARNESS_ENV[@]}" npm --prefix backend run build-dossier
npm --prefix backend run check:gates

echo "=== Completed Staging Evidence Run (${ABATE_MEASURED_ENV}, commit ${COMMIT_SHA}). ==="
echo "Settled next steps (exact commit/dossier/sign-off order):"
echo "  1. Verify FIXED_ENV_MEASURED in slo/restore/explain/kill-switch/incident reports and pilotScaleVerified=true."
echo "  2. Copy staging evidence + external-challenge-report.json + human-filled open-signoffs.md/decisions-register.md/slo-manifest.v1.yaml into the repo and make ONE evidence+governance commit (zero code changes)."
echo "  3. At that exact final HEAD, run ABATE_IMAGE_DIGESTS='{\"backend\":\"...\",\"frontend\":\"...\"}' npm --prefix backend run build-dossier && npm --prefix backend run check:gates (expect 9/10 PASS; G10 pending)."
echo "  4. Named Release Authority runs npm --prefix backend run sign-dossier -- --signer=\"...\" --role=\"...\" --decision=GO|CONDITIONAL_GO|NO_GO --scope=\"...\" --conditions=\"...\" --expiry-days=14 at that same HEAD (G10 -> PASS)."
echo "  5. Archive the signed evidence/release-dossier.json + evidence/dossier-signoff.json (if committed as the final release-record commit, do NOT re-run build-dossier afterward)."
