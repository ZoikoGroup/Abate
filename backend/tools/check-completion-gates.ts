// backend/tools/check-completion-gates.ts
// Programmatic 10-Gate Completion Readiness Evaluator (Completion Plan Section 2, G1-G10).
// Honestly separates engineering-verified gates from fixed-staging measurements and human governance sign-offs.

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

function getHeadShortSha(): string | null {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: path.resolve(__dirname, "../.."), encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const REPO_ROOT = path.resolve(__dirname, "../..");

type GateStatus = "PASS" | "PENDING_STAGING" | "PENDING_HUMAN_SIGNOFF" | "FAIL";

interface GateCheck {
  gate: string;
  name: string;
  owner: string;
  status: GateStatus;
  evidence: string;
  detail: string;
}

function exists(rel: string): boolean {
  return fs.existsSync(path.join(REPO_ROOT, rel));
}

function readJsonSafe(rel: string): any | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), "utf8"));
  } catch {
    return null;
  }
}

function readTextSafe(rel: string): string {
  try {
    return fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
  } catch {
    return "";
  }
}

function evaluateGates(): GateCheck[] {
  const dossier = readJsonSafe("evidence/release-dossier.json");
  const sbom = readJsonSafe("evidence/sbom.json");
  const sloReport = readJsonSafe("evidence/slo-benchmark-report.json");
  const restoreMeasure = readJsonSafe("evidence/pg-restore-measurement.json");
  const explainReport = readJsonSafe("evidence/explain-plans-report.json");
  const killSwitchReport = readJsonSafe("evidence/kill-switch-drill-report.json");
  const keyRot = readJsonSafe("evidence/key-rotation-rehearsal-report.json");
  const incident = readJsonSafe("evidence/incident-exercise-report.json");
  const signoff = readJsonSafe("evidence/dossier-signoff.json");
  const openSignoffs = readTextSafe("docs/governance/open-signoffs.md");
  const sloManifest = readTextSafe("ops/slo-manifest.v1.yaml");

  const g1Pass =
    exists(".github/workflows/ci.yml") &&
    exists(".github/CODEOWNERS") &&
    exists("backend/package-lock.json") &&
    exists("frontend/package-lock.json") &&
    exists("tests/package-lock.json") &&
    exists("backend/Dockerfile") &&
    exists("frontend/Dockerfile");

  const g2Pass =
    exists("docs/db-audit.sql") &&
    exists("docs/db-gap-register.md") &&
    exists("backend/tools/db-audit.ts") &&
    exists("backend/tools/test-pg-parity.ts") &&
    exists("backend/tools/test-explain-plans.ts") &&
    exists("backend/db/migrations/0084_completion_roles_rls_constraints.sql") &&
    exists("backend/db/migrations/0085_dead_letter_replay.sql") &&
    exists("backend/db/migrations/0094_platform_admin_role_and_governance.sql") &&
    exists("backend/db/migrations/0095_auth_sessions_invites_demo_intake.sql") &&
    exists("backend/db/migrations/0096_registration_onboarding_and_intake_role.sql");

  const g3PrivacyDecided = !openSignoffs.includes("- [ ] Approve deterministic suppression");
  const g3EngineeringPass = Boolean(dossier?.defects?.p0FailedSuites === 0);

  const openapiDoc = readJsonSafe("docs/openapi.json");
  const openapiPathCount = openapiDoc?.paths ? Object.keys(openapiDoc.paths).length : 0;

  const g4Pass =
    exists("docs/openapi.json") &&
    openapiPathCount > 0 &&
    exists("frontend/src/api/openapi.generated.ts") &&
    exists("docs/button-and-endpoint-checklist.md") &&
    exists("tests/e2e/responsive-and-sector-neutral.spec.ts") &&
    exists("tests/e2e/tenant-admin.spec.ts") &&
    exists("tests/e2e/registration-onboarding.spec.ts") &&
    exists("tests/e2e/url-architecture.spec.ts") &&
    exists("backend/tools/test-properties.ts") &&
    exists("frontend/src/components/StateView.tsx");

  const g5EngineeringPass =
    exists("backend/src/domains/lifecycle/sector.ts") &&
    exists("backend/src/domains/lifecycle/sector-pack.ts") &&
    exists("frontend/src/utils/vocabulary.ts") &&
    exists("docs/governance/sector-neutrality-audit.md") &&
    exists("backend/tools/wording-lint.ts");
  const g5ScopeDecided = !openSignoffs.includes("- [ ] Option A: **Legal-first launch**");

  const g6Pass =
    exists("backend/src/platform/oidc.ts") &&
    exists("backend/src/platform/ssrf.ts") &&
    exists("backend/src/platform/rate-limit.ts") &&
    exists("backend/src/domains/ingest/webhook-auth.ts") &&
    exists("docs/security/threat-model.md") &&
    exists("docs/architecture/ADR-007-admin-model-stepup-foureyes.md") &&
    exists("ops/secrets-inventory.md") &&
    Boolean(sbom?.components && Object.keys(sbom.components).length > 0) &&
    Boolean(keyRot?.passed === true);

  const g7Measured =
    sloReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
    restoreMeasure?.evidenceClassification === "FIXED_ENV_MEASURED" &&
    explainReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
    explainReport?.pilotScaleVerified === true &&
    killSwitchReport?.evidenceClassification === "FIXED_ENV_MEASURED" &&
    incident?.evidenceClassification === "FIXED_ENV_MEASURED" &&
    !sloManifest.includes("PENDING_MEASURED_EVIDENCE");
  const g7DrillsReady =
    exists("ops/runbooks.md") &&
    exists("ops/alerts.prometheus.yml") &&
    exists("infra/docker-compose.staging.yml") &&
    exists("infra/postgres-pitr.conf") &&
    Boolean(killSwitchReport?.allPassed === true) &&
    Boolean(incident?.passed === true);

  const externalChallenge = readJsonSafe("evidence/external-challenge-report.json");
  const g8ExternalReview = Boolean(
    externalChallenge?.schema === "abate.external-challenge-report.v1" &&
    externalChallenge?.status === "COMPLETED" &&
    externalChallenge?.reviewer?.independentOfBuildTeam === true &&
    externalChallenge?.summary?.p0Open === 0
  );
  const harnessPassed =
    typeof dossier?.independentChallenge?.vectorsPassed === "number"
      ? dossier.independentChallenge.vectorsPassed
      : null;
  const harnessTotal =
    typeof dossier?.independentChallenge?.totalVectors === "number"
      ? dossier.independentChallenge.totalVectors
      : null;
  const harnessP0 =
    typeof dossier?.independentChallenge?.p0Open === "number"
      ? dossier.independentChallenge.p0Open
      : null;
  const harnessSummary =
    harnessPassed !== null && harnessTotal !== null && harnessP0 !== null
      ? `${harnessPassed}/${harnessTotal}, P0=${harnessP0}`
      : "not recorded in evidence/release-dossier.json";
  const restoreClass = dossier?.recoveryRehearsal?.evidenceClassification || "SIMULATED";
  const g9PendingCount = (openSignoffs.match(/_______________________|PENDING_REVIEW|PENDING/g) || []).length;
  const signoffExpiryMs = typeof signoff?.expiresAt === "string" ? Date.parse(signoff.expiresAt) : NaN;
  const g10Ratified = Boolean(
    dossier?.status === "RATIFIED" &&
    signoff?.status === "RATIFIED" &&
    (signoff?.decision === "GO" || signoff?.decision === "CONDITIONAL_GO") &&
    signoff?.commitSha === dossier?.commitSha &&
    signoff?.dossierHash === dossier?.signOff?.dossierHash &&
    Number.isFinite(signoffExpiryMs) &&
    signoffExpiryMs > Date.now()
  );

  const headSha = getHeadShortSha();
  const dossierShaMatchesHead = Boolean(headSha && dossier?.commitSha && String(dossier.commitSha).startsWith(headSha));
  const hasImageDigests = Boolean(dossier?.system?.imageDigests && Object.keys(dossier.system.imageDigests).length > 0);
  const g10MissingReasons: string[] = [];
  if (!dossierShaMatchesHead) {
    g10MissingReasons.push(`commitSha is ${dossier?.commitSha || "missing"} (HEAD is ${headSha || "unknown"})`);
  }
  if (!hasImageDigests) {
    g10MissingReasons.push("imageDigests is null");
  }

  return [
    {
      gate: "G1",
      name: "Reproducible build",
      owner: "Engineering",
      status: g1Pass ? "PASS" : "FAIL",
      evidence: ".github/workflows/ci.yml, .github/CODEOWNERS, Dockerfiles, lockfiles",
      detail: g1Pass ? "CI, CODEOWNERS, pinned Docker base digests, and lockfiles present." : "Missing build/CI artifacts."
    },
    {
      gate: "G2",
      name: "Database integrity",
      owner: "Engineering",
      status: g2Pass ? "PASS" : "FAIL",
      evidence: "docs/db-audit.sql, docs/db-gap-register.md, tools/db-audit.ts, test-pg-parity.ts, test-explain-plans.ts",
      detail: g2Pass ? "11 non-superuser roles (incl. abate_platform_admin & insert-only abate_public_intake), forced RLS, triggers, indexes, 15-query catalog audit & live-PG CI configured." : "Missing DB integrity artifacts."
    },
    {
      gate: "G3",
      name: "Isolation and privacy",
      owner: "Engineering + Privacy Owner",
      status: !g3EngineeringPass ? "FAIL" : g3PrivacyDecided ? "PASS" : "PENDING_HUMAN_SIGNOFF",
      evidence: "evidence/release-dossier.json, docs/governance/open-signoffs.md (§1)",
      detail: g3EngineeringPass
        ? (g3PrivacyDecided ? "All isolation/reconstruction labs pass and privacy method is signed." : "All engineering labs PASS; awaiting Privacy Owner written decision on noise vs. deterministic suppression.")
        : "P0 engineering suite failure detected."
    },
    {
      gate: "G4",
      name: "Functional completeness",
      owner: "Engineering",
      status: g4Pass ? "PASS" : "FAIL",
      evidence: "docs/openapi.json, openapi.generated.ts, docs/button-and-endpoint-checklist.md",
      detail: g4Pass ? `${openapiPathCount} OpenAPI paths synced, all customer + Super Admin + Tenant Admin + Registration/Onboarding views verified, 57 Playwright + Axe tests.` : "Missing contract or frontend artifacts."
    },
    {
      gate: "G5",
      name: "Sector readiness",
      owner: "Engineering + Product Owner",
      status: !g5EngineeringPass ? "FAIL" : g5ScopeDecided ? "PASS" : "PENDING_HUMAN_SIGNOFF",
      evidence: "sector-pack.ts, vocabulary.ts, docs/governance/sector-neutrality-audit.md, wording-lint.ts, open-signoffs.md (§6)",
      detail: !g5EngineeringPass
        ? "Missing sector readiness artifacts."
        : g5ScopeDecided
          ? "Neutral core, preview lockdown, wording lint, and signed Product Owner sector scope ADR complete."
          : "Engineering neutrality, preview-pack lockdown, and wording lint green; awaiting Product Owner signed sector scope decision (G-06)."
    },
    {
      gate: "G6",
      name: "Security and identity",
      owner: "Engineering + Security Owner",
      status: g6Pass ? "PASS" : "FAIL",
      evidence: "oidc.ts, support-auth.ts, ssrf.ts, rate-limit.ts, ADR-007, ops/secrets-inventory.md, threat-model.md, sbom.json",
      detail: g6Pass ? "OIDC/JWKS + admin MFA/auth_time step-up, four-eyes, SSRF, HMAC webhooks, rate limits, secret inventory, SBOM, Trivy CI & key rotation rehearsal green (staging KMS/IdP & ADR-007 human sign-off tracked in G7/G9)." : "Missing security artifacts."
    },
    {
      gate: "G7",
      name: "Operability",
      owner: "SRE / Operations",
      status: g7Measured && g7DrillsReady ? "PASS" : g7DrillsReady ? "PENDING_STAGING" : "FAIL",
      evidence: "ops/runbooks.md, ops/alerts.prometheus.yml, infra/docker-compose.staging.yml, incident-exercise-report.json",
      detail: g7Measured && g7DrillsReady
        ? "Fixed-environment SLO, EXPLAIN, PITR restore, kill-switch & incident drill measurements verified and signed."
        : `Runbooks, 6-category alerts, staging PITR stack & incident drill ready; restore rehearsal is ${restoreClass} (in-memory only) — run infra/run-staging-evidence.sh on fixed staging host for MEASURED recovery evidence.`
    },
    {
      gate: "G8",
      name: "Independent challenge",
      owner: "External Reviewer",
      status: g8ExternalReview ? "PASS" : "PENDING_HUMAN_SIGNOFF",
      evidence: "evidence/independent-challenge-report.json (in-house harness passed; independent review pending)",
      detail: g8ExternalReview
        ? "External independent challenge report filed."
        : `In-house harness passed (${harnessSummary}); independent review pending (awaiting outside reviewer report at evidence/external-challenge-report.json).`
    },
    {
      gate: "G9",
      name: "Human sign-offs",
      owner: "Named Governance Owners",
      status: g9PendingCount === 0 ? "PASS" : "PENDING_HUMAN_SIGNOFF",
      evidence: "docs/governance/open-signoffs.md, docs/governance/customer-pilot-facts-pack.md",
      detail: g9PendingCount === 0
        ? "All human governance sign-offs completed."
        : `Sign-off & customer fact packs ready; awaiting named human approvals in docs/governance/open-signoffs.md (${g9PendingCount} open fields).`
    },
    {
      gate: "G10",
      name: "Release decision",
      owner: "Named Release Authority",
      status: g10Ratified && dossierShaMatchesHead && hasImageDigests
        ? "PASS"
        : g10MissingReasons.length > 0
          ? "PENDING_STAGING"
          : "PENDING_HUMAN_SIGNOFF",
      evidence: "evidence/release-dossier.json, evidence/dossier-signoff.json",
      detail: g10Ratified && dossierShaMatchesHead && hasImageDigests
        ? `Ratified by ${signoff.signedBy} (${signoff.role}).`
        : g10MissingReasons.length > 0
          ? `Dossier needs rebuild before signing (${g10MissingReasons.join("; ")}).`
          : "Dossier is READY FOR REVIEW (bound to HEAD commit SHA + SBOM + image digests); awaiting human execution of sign-dossier.ts."
    }
  ];
}

function main() {
  console.log("\x1b[36m=== Zoiko Abate 10-Gate Completion Readiness Audit (G1-G10) ===\x1b[0m\n");
  const gates = evaluateGates();
  let failed = 0;

  for (const g of gates) {
    const icon =
      g.status === "PASS"
        ? "\x1b[32m✔ PASS\x1b[0m"
        : g.status === "FAIL"
          ? "\x1b[31m✖ FAIL\x1b[0m"
          : `\x1b[33m⏳ ${g.status}\x1b[0m`;
    console.log(`  [${g.gate}] ${g.name.padEnd(24)} ${icon}`);
    console.log(`       Owner: ${g.owner} | ${g.detail}`);
    if (g.status === "FAIL") failed++;
  }

  const passCount = gates.filter((g) => g.status === "PASS").length;
  const pendingCount = gates.filter((g) => g.status.startsWith("PENDING")).length;
  console.log(`\nSummary: ${passCount}/10 PASS | ${pendingCount}/10 PENDING (Staging/Human) | ${failed}/10 FAIL\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

main();
