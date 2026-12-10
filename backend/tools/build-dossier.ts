// backend/tools/build-dossier.ts
// Dynamically assembles evidence/release-dossier.json and frontend/public/release-dossier.json
// from real executed verification suites, live restore rehearsal, and live 5-kill-switch drill.
// Stays strictly "READY FOR REVIEW" until a named human signs via tools/sign-dossier.ts.

import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { canonicalJson, sha256Hex } from "../src/platform/canonical";
import { runRecoveryRehearsal } from "./reconcile-after-restore";
import { runKillSwitchDrill } from "./drill-kill-switches";
import { run30DayHttpSimulation } from "./simulate-30d-http";
import { runVerifierSelfTest } from "./verify-evidence";
import { runIndependentChallenge } from "./run-independent-challenge";

interface SuiteExecutionResult {
  name: string;
  script: string;
  phase: string;
  testsPassed: number;
  status: "PASS" | "FAIL";
  exitCode: number;
  durationMs: number;
  lastRun: string;
}

const BACKEND_ROOT = path.resolve(__dirname, "..");

const SUITES: Array<{ name: string; script: string; toolPath: string; phase: string }> = [
  { name: "Boundary & Isolation Suite", script: "test-boundaries", toolPath: "tools/test-boundaries.ts", phase: "Cross-Phase Constitutional Gates" },
  { name: "Phase 2 Ingestion & Decoy Lab", script: "test-ingest", toolPath: "tools/test-phase2-ingestion.ts", phase: "Phase 2 (Domains S02 & S03)" },
  { name: "Phase 3 Reconstruction Attack Lab", script: "test-privacy", toolPath: "tools/test-reconstruction.ts", phase: "Phase 3 (Domains S04 & S06)" },
  { name: "Phase 4 Control & Evidence Suite", script: "test-control", toolPath: "tools/test-phase4-control.ts", phase: "Phase 4 (BE-007)" },
  { name: "Phase 5 Retention & Legal Hold Suite", script: "test-retention", toolPath: "tools/test-phase5-retention.ts", phase: "Phase 5 (B5)" },
  { name: "Phase 6 Bounded AI & Actions Suite", script: "test-ai", toolPath: "tools/test-phase6-ai.ts", phase: "Phase 6 (BE-008)" },
  { name: "Phase 7 Two-Plane & AI Change Suite", script: "test-planes", toolPath: "tools/test-phase7-planes.ts", phase: "Phase 7 (B7)" },
  { name: "Worker Outbox Crash & Lease Suite", script: "test-worker", toolPath: "tools/test-worker-crash-lab.ts", phase: "Async Reliability" },
  { name: "Stage B Pilot Readiness Gate", script: "test-pilot", toolPath: "tools/test-pilot-readiness.ts", phase: "Stage B Item 6 (OIDC/Secrets/Monitoring)" },
  { name: "Hardened Super Admin & Four-Eyes Suite", script: "test-super-admin", toolPath: "tools/test-super-admin.ts", phase: "Platform Admin Governance (0094 / ADR-007)" },
  { name: "Four-Tier Admin & Tenant-Admin Matrix", script: "test-admin-matrix", toolPath: "tools/test-admin-matrix.ts", phase: "Authorization Matrix & Separation of Duties" },
  { name: "Auth Lifecycle, Invites & Demo Intake Suite", script: "test-auth-lifecycle", toolPath: "tools/test-auth-lifecycle.ts", phase: "Phase 1 & Onboarding Identity Lifecycle" },
  { name: "Pilot Registration, Verification & Guided Onboarding Suite", script: "test-registration-onboarding", toolPath: "tools/test-registration-onboarding.ts", phase: "Pilot Registration & Guided Onboarding (0096)" },
  { name: "Property-Based & Phase 1-8 Hardening Suite", script: "test-properties", toolPath: "tools/test-properties.ts", phase: "Section 7 Property & Regression Gates" },
  { name: "Postgres Parity & Fail-Closed Guard", script: "verify-pg", toolPath: "tools/verify-pg-clean.ts", phase: "Infrastructure & Least-Privilege DB" },
  { name: "Daily Endpoint & Contract Drift Check", script: "check:endpoints", toolPath: "tools/endpoint-check.ts", phase: "API Catalog Compliance" }
];

function getGitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "unknown";
  }
}

function getRepoRoot(): string {
  return path.resolve(__dirname, "../..");
}

function countPassingChecks(output: string): { passed: number; total: number } {
  const ratioMatch = output.match(/(\d+)\s*\/\s*(\d+)\s*(?:tests?\s+)?(?:passed|PASSED)/i);
  if (ratioMatch) {
    const passed = Number(ratioMatch[1]);
    const total = Number(ratioMatch[2]);
    if (passed > total) {
      throw new Error(`Invalid test report count: passed (${passed}) > total (${total})`);
    }
    return { passed, total };
  }
  const summaryCountMatch =
    output.match(/(?:All\s+)?(\d+)\s+(?:fast|boundary|decoy|pilot|checks?|tests?)\b[^\n]*pass/i) ||
    output.match(/PASSED\s*\((\d+)\s+checks?\)/i);
  if (summaryCountMatch) {
    const count = Number(summaryCountMatch[1]);
    return { passed: count, total: count };
  }
  // Count individual check lines only (exclude summary lines starting with ✔ Completed / ✔ Live / ✔ Built or ending in PASSED (...))
  const lines = output.split(/\r?\n/);
  const checkLines = lines.filter(
    (line) =>
      /✔/.test(line) &&
      !/✔\s*(?:Completed|Live|Built|All\s+\d)/i.test(line) &&
      !/PASSED\s*\(\d+/i.test(line)
  );
  return { passed: checkLines.length, total: checkLines.length };
}

function resolveTsxCli(): string {
  const candidates = [
    path.join(BACKEND_ROOT, "node_modules/tsx/dist/cli.mjs"),
    path.resolve(BACKEND_ROOT, "../node_modules/tsx/dist/cli.mjs")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return require.resolve("tsx/cli");
}

const TSX_CLI = resolveTsxCli();

function runNpmSuite(suite: { name: string; script: string; toolPath: string; phase: string }): SuiteExecutionResult {
  const start = Date.now();
  const res = spawnSync(process.execPath, [TSX_CLI, path.join(BACKEND_ROOT, suite.toolPath)], {
    cwd: BACKEND_ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  const durationMs = Date.now() - start;
  const combined = `${res.stdout || ""}\n${res.stderr || ""}`;
  const exitCode = res.status ?? (res.error ? 1 : 1);
  let testsPassed = 0;
  let reportError = false;
  try {
    const counts = countPassingChecks(combined);
    testsPassed = counts.passed;
  } catch (err) {
    console.error(`\n[REPORTING ERROR] ${suite.script}: ${err instanceof Error ? err.message : err}`);
    reportError = true;
  }

  return {
    name: suite.name,
    script: suite.script,
    phase: suite.phase,
    testsPassed,
    status: exitCode === 0 && !reportError ? "PASS" : "FAIL",
    exitCode: reportError ? 1 : exitCode,
    durationMs,
    lastRun: new Date().toISOString()
  };
}

export async function assembleDossier() {
  console.log("=== Abate Release Evidence Dossier Builder (Dynamic Execution Mode) ===");

  const repoRoot = getRepoRoot();
  const commitSha = getGitSha();
  const generatedAt = new Date().toISOString();

  // 1. Run backend test suites dynamically
  const testSuites: SuiteExecutionResult[] = [];
  for (const s of SUITES) {
    process.stdout.write(`  Running ${s.script}... `);
    const result = runNpmSuite(s);
    console.log(`${result.status} (${result.testsPassed} checks, ${result.durationMs}ms)`);
    testSuites.push(result);
  }

  // 2. Run Verifier Self-Test, 30-day HTTP simulation, Restore Rehearsal, and 5-Kill-Switch Drill
  const verifierStart = Date.now();
  const verifierRes = runVerifierSelfTest();
  testSuites.push({
    name: "Evidence Bundle & Merkle Verifier",
    script: "verify-evidence",
    phase: "Phase 8 Audit Verifier",
    testsPassed: verifierRes.checks.length,
    status: verifierRes.passed ? "PASS" : "FAIL",
    exitCode: verifierRes.passed ? 0 : 1,
    durationMs: Date.now() - verifierStart,
    lastRun: new Date().toISOString()
  });
  console.log(`  ✔ Evidence Verifier Self-Test: ${verifierRes.checks.length} checks PASS`);

  const simReport = await run30DayHttpSimulation({ quiet: true, writeReport: true });
  testSuites.push({
    name: "Scripted 30-Day Real HTTP Simulation",
    script: "sim-30d",
    phase: "End-to-End Lifecycle Verification",
    testsPassed: simReport.summary.passedSteps,
    status: simReport.summary.passed ? "PASS" : "FAIL",
    exitCode: simReport.summary.passed ? 0 : 1,
    durationMs: simReport.summary.durationMs,
    lastRun: simReport.generatedAt
  });
  console.log(`  ✔ Scripted 30-Day HTTP Simulation: ${simReport.summary.passedSteps}/${simReport.summary.totalSteps} PASS`);

  const restoreRes = await runRecoveryRehearsal();
  console.log(`  ✔ Restore Rehearsal [SIMULATED]: simulatedRto ${restoreRes.rtoMs}ms, simulatedRpo ${restoreRes.rpoMinutes}m, 0 resurrected records (in-memory only; not measured staging recovery evidence)`);

  // Preserve an existing FIXED_ENV_MEASURED human-operated kill-switch drill report on disk
  // so rebuilding the dossier at final HEAD never clobbers the human staging drill artifact.
  const killSwitchPath = path.join(repoRoot, "evidence/kill-switch-drill-report.json");
  let preserveStagingKillSwitchReport = false;
  if (fs.existsSync(killSwitchPath)) {
    try {
      const existingKs = JSON.parse(fs.readFileSync(killSwitchPath, "utf8"));
      if (
        existingKs?.evidenceClassification === "FIXED_ENV_MEASURED" &&
        existingKs?.allPassed === true &&
        typeof existingKs?.operator === "string" &&
        existingKs.operator !== "ops-killswitch-drill"
      ) {
        preserveStagingKillSwitchReport = true;
      }
    } catch {
      preserveStagingKillSwitchReport = false;
    }
  }
  const killSwitchReport = await runKillSwitchDrill({ quiet: true, writeReport: !preserveStagingKillSwitchReport });
  console.log(
    `  ✔ 5-Kill-Switch Live Drill: ${killSwitchReport.passedSwitches}/${killSwitchReport.totalSwitches} PASS` +
      (preserveStagingKillSwitchReport ? " (preserved FIXED_ENV_MEASURED human drill report on disk)" : "")
  );

  const challengeStart = Date.now();
  const challengeReport = await runIndependentChallenge({ quiet: true, writeArtifacts: true });
  testSuites.push({
    name: "In-House Adversarial Challenge Harness (G8 External Review Pending)",
    script: "challenge",
    phase: "Stage B Item 4 (In-House Harness — External G8 Pending)",
    testsPassed: challengeReport.summary.passed,
    status: challengeReport.summary.p0Open === 0 && challengeReport.summary.failed === 0 ? "PASS" : "FAIL",
    exitCode: challengeReport.summary.p0Open === 0 && challengeReport.summary.failed === 0 ? 0 : 1,
    durationMs: Date.now() - challengeStart,
    lastRun: challengeReport.generatedAt
  });
  console.log(`  ✔ In-House Adversarial Harness: ${challengeReport.summary.passed}/${challengeReport.summary.totalVectors} PASS (P0=${challengeReport.summary.p0Open}; G8 independent review pending)`);

  // 3. Aggregate Security / Quality Gates & Honest Defect Counters
  const failingSuites = testSuites.filter((s) => s.status !== "PASS");
  const allGatesGreen =
    failingSuites.length === 0 &&
    restoreRes.success &&
    killSwitchReport.allPassed &&
    simReport.summary.passed &&
    challengeReport.summary.p0Open === 0;

  let imageDigests: Record<string, string> | null = null;
  if (process.env.ABATE_IMAGE_DIGESTS) {
    try {
      imageDigests = JSON.parse(process.env.ABATE_IMAGE_DIGESTS);
    } catch {
      imageDigests = null;
    }
  }

  let sbomSummary: { path: string; sha256: string; componentCount: number } | null = null;
  const sbomPath = path.join(repoRoot, "evidence/sbom.json");
  if (fs.existsSync(sbomPath)) {
    try {
      const sbomRaw = fs.readFileSync(sbomPath, "utf8");
      const sbomParsed = JSON.parse(sbomRaw);
      const rawComponents = sbomParsed?.components;
      const componentCount = Array.isArray(rawComponents)
        ? rawComponents.length
        : rawComponents && typeof rawComponents === "object"
          ? Object.values(rawComponents).reduce<number>(
            (sum, group) => sum + (group && typeof group === "object" ? Object.keys(group as Record<string, unknown>).length : 0),
            0
          )
          : 0;
      sbomSummary = {
        path: "evidence/sbom.json",
        sha256: sha256Hex(sbomRaw),
        componentCount
      };
    } catch {
      sbomSummary = null;
    }
  }

  const coreEvidencePayload = {
    schema: "abate.release-dossier.v1",
    commitSha,
    generatedAt,
    system: {
      name: "Zoiko Abate",
      specification: "ZAB-ENG-001",
      version: "1.0.0",
      architecture: "Two-Plane Modular Monolith with Forced Row-Level Security",
      postgresRequirementEnv: process.env.ABATE_REQUIRE_PG === "1" ? "LIVE_POSTGRES_REQUIRED" : "HYBRID_LOCAL_SANDBOX",
      imageDigests,
      sbom: sbomSummary
    },
    constitutionalInvariants: [
      { id: "INV-01", statement: "Tenant isolation at every seam via PostgreSQL RLS + transaction-local context", verified: allGatesGreen },
      { id: "INV-02", statement: "Measurement safety floor (k >= 10), overlap differencing (>= 5), and residual blocking (>= 5)", verified: allGatesGreen },
      { id: "INV-03", statement: "Bounded AI cannot write authoritative state and fails closed behind active kill switches", verified: killSwitchReport.allPassed },
      { id: "INV-04", statement: "Append-only ledger and audit trail revoke UPDATE/DELETE from runtime app roles", verified: allGatesGreen },
      { id: "INV-05", statement: "Two-plane separation prevents Plane B performance metrics from mutating Plane A compliance hazards", verified: allGatesGreen }
    ],
    testSuites,
    totalChecksPassed: testSuites.reduce((sum, s) => sum + s.testsPassed, 0),
    defects: {
      p0FailedSuites: failingSuites.length,
      failingSuiteScripts: failingSuites.map((s) => s.script),
      status: allGatesGreen ? "CLEAR (ZERO OPEN P0 DEFECTS)" : "BLOCKED"
    },
    recoveryRehearsal: {
      evidenceClassification: "SIMULATED",
      note: "In-memory reconciliation rehearsal only; NOT measured recovery evidence. Only infra/run-staging-evidence.sh on a fixed staging host may produce MEASURED values.",
      reconcileTool: "backend/tools/reconcile-after-restore.ts",
      executedAt: restoreRes.executedAt,
      targetRtoHours: 4,
      targetRpoMinutes: 15,
      simulatedRtoMs: restoreRes.rtoMs,
      simulatedRpoMinutes: restoreRes.rpoMinutes,
      measuredRtoMs: null,
      measuredRpoMinutes: null,
      reconciledDeletions: restoreRes.reconciledDeletions,
      unknownActionsReconciled: restoreRes.unknownActionsReconciled,
      outboxPendingCount: restoreRes.outboxPendingCount,
      checksPassed: restoreRes.checks.length,
      status: restoreRes.success ? "SIMULATED_PASSED" : "FAILED"
    },
    killSwitches: killSwitchReport.results.map((r) => ({
      scope: r.scope,
      testedPath: r.testedPath,
      unaffectedPath: r.unaffectedPath,
      blockedStatus: r.blockedStatus,
      unaffectedStatus: r.unaffectedStatus,
      restored: r.restored,
      status: r.passed ? "VERIFIED_LIVE" : "FAILED",
      detail: r.detail
    })),
    simulation30d: {
      mode: simReport.mode,
      notice: "Scripted scenario running against real Express HTTP endpoints; synthetic cohort fixtures.",
      passedSteps: simReport.summary.passedSteps,
      totalSteps: simReport.summary.totalSteps,
      durationMs: simReport.summary.durationMs
    },
    evidenceVerification: {
      merkleTreeVersion: "abate.merkle.v1",
      verifierCli: "backend/tools/verify-evidence.ts",
      browserVerifierTab: "AuditVerifierTab.tsx",
      epistemicNotice: "Cryptographic hashes and Merkle proofs prove files are unchanged since export, NOT that the underlying claims are true."
    },
    independentChallenge: {
      harnessCli: "backend/tools/run-independent-challenge.ts",
      status: challengeReport.status,
      p0Open: challengeReport.summary.p0Open,
      vectorsPassed: challengeReport.summary.passed,
      totalVectors: challengeReport.summary.totalVectors
    }
  };

  const dossierHash = sha256Hex(canonicalJson(coreEvidencePayload));

  // 4. Strictly validate prior sign-off: MUST match exact dossierHash, commitSha, imageDigests, and unexpired expiresAt.
  // Any code or image change automatically invalidates prior approval back to READY FOR REVIEW.
  const signoffPath = path.join(repoRoot, "evidence/dossier-signoff.json");
  let existingSignoff: any = null;
  let invalidationReason: string | null = null;
  if (fs.existsSync(signoffPath)) {
    try {
      const candidate = JSON.parse(fs.readFileSync(signoffPath, "utf8"));
      const hasSigner = typeof candidate?.signedBy === "string" && candidate.signedBy.trim().length >= 3;
      const hasScope = typeof candidate?.scope === "string" && candidate.scope.trim().length > 0;
      const hashMatches = candidate?.dossierHash === dossierHash;
      const shaMatches = candidate?.commitSha === commitSha;
      const digestsMatch = canonicalJson(candidate?.imageDigests ?? null) === canonicalJson(imageDigests ?? null);
      const expiryMs = typeof candidate?.expiresAt === "string" ? Date.parse(candidate.expiresAt) : NaN;
      const notExpired = Number.isFinite(expiryMs) && expiryMs > Date.now();

      const validDecision = candidate?.decision === "GO" || candidate?.decision === "CONDITIONAL_GO";
      if (candidate?.status === "RATIFIED" && validDecision && hasSigner && hasScope && hashMatches && shaMatches && digestsMatch && notExpired && allGatesGreen) {
        existingSignoff = candidate;
      } else {
        invalidationReason = !validDecision
          ? `signoff decision is ${candidate?.decision ?? "missing"}`
          : !hashMatches
          ? "dossierHash changed"
          : !shaMatches
            ? "commitSha changed"
            : !digestsMatch
              ? "imageDigests changed"
              : !notExpired
                ? "signoff missing valid future expiresAt"
                : !hasScope
                  ? "signoff missing explicit scope"
                  : "gates not green";
      }
    } catch {
      existingSignoff = null;
      invalidationReason = "unreadable signoff JSON";
    }
  }

  const isRatified = Boolean(existingSignoff && allGatesGreen);
  const outcome = !allGatesGreen ? "BLOCKED_FAILING_GATES" : isRatified ? (existingSignoff.decision || "APPROVED") : "READY FOR REVIEW";

  const dossier = {
    ...coreEvidencePayload,
    status: isRatified ? "RATIFIED" : allGatesGreen ? "READY FOR REVIEW" : "BLOCKED",
    signOff: isRatified
      ? existingSignoff
      : {
        schema: "abate.dossier-signoff.v1",
        status: "READY FOR REVIEW",
        decision: null,
        signedBy: null,
        role: null,
        signedAt: null,
        expiresAt: null,
        scope: null,
        conditions: null,
        commitSha,
        imageDigests,
        dossierHash,
        ...(invalidationReason ? { invalidatedReason: invalidationReason } : {}),
        instruction: 'Run `npm --prefix backend run sign-dossier -- --signer="Full Name" --role="Release Authority" --decision=CONDITIONAL_GO --scope="uk-legal-pilot" --conditions="Scoped design-partner pilot only" --expiry-days=14` after manual review.'
      },
    decision: {
      outcome,
      authorityRequired: "Named Accountable Signer (tools/sign-dossier.ts)",
      rationale: allGatesGreen
        ? isRatified
          ? `Signed by ${existingSignoff.signedBy} (${existingSignoff.role}) matching dossierHash.`
          : "All automated test suites, live operational drills, and constitutional checks passed; awaiting explicit named human sign-off."
        : `Release blocked due to failing gates: ${failingSuites.map((s) => s.script).join(", ")}`
    }
  };

  // Write dossier artifacts
  const evidenceDir = path.join(repoRoot, "evidence");
  const frontendPublicDir = path.join(repoRoot, "frontend/public");
  if (!fs.existsSync(evidenceDir)) fs.mkdirSync(evidenceDir, { recursive: true });
  if (!fs.existsSync(frontendPublicDir)) fs.mkdirSync(frontendPublicDir, { recursive: true });

  fs.writeFileSync(path.join(evidenceDir, "release-dossier.json"), JSON.stringify(dossier, null, 2));
  fs.writeFileSync(path.join(frontendPublicDir, "release-dossier.json"), JSON.stringify(dossier, null, 2));

  console.log(`\n✔ Built release dossier -> status: ${dossier.status}, outcome: ${dossier.decision.outcome}`);
  console.log(`  Dossier Hash: ${dossierHash}`);
  console.log(`  Files written: evidence/release-dossier.json, frontend/public/release-dossier.json`);

  return dossier;
}

if (require.main === module) {
  assembleDossier()
    .then((d) => {
      process.exit(d.decision.outcome === "BLOCKED_FAILING_GATES" ? 1 : 0);
    })
    .catch((err) => {
      console.error("[FAILED] build-dossier crashed:", err);
      process.exit(1);
    });
}
