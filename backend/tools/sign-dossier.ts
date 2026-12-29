// backend/tools/sign-dossier.ts
// Explicit Named Human Sign-Off for Phase 8 Release Dossier.
// Binds signer identity, role, and timestamp to the cryptographic SHA-256 dossierHash.

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { dossierUnchanged } from "../src/platform/dossier";

type ReleaseDecision = "GO" | "CONDITIONAL_GO" | "NO_GO";
const VALID_DECISIONS: ReleaseDecision[] = ["GO", "CONDITIONAL_GO", "NO_GO"];

function parseArg(flag: string): string | null {
  const prefix = `--${flag}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  if (!found) return null;
  return found.slice(prefix.length).trim() || null;
}

function getCurrentGitSha(): string | null {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim() || null;
  } catch {
    return null;
  }
}

function getDirtySourceFiles(): string[] {
  try {
    const out = execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
    const allowedPrefixes = [
      "evidence/",
      "frontend/public/release-dossier.json",
      "frontend/public/test-report.json"
    ];
    return out
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter(Boolean)
      .filter((filePath) => !allowedPrefixes.some((prefix) => filePath === prefix || filePath.startsWith(prefix)));
  } catch {
    return [];
  }
}

function main() {
  const signer = parseArg("signer");
  const role = parseArg("role") || "Accountable Release Authority";
  const decisionRaw = parseArg("decision")?.toUpperCase().replace(/\s+/g, "_") as ReleaseDecision | undefined;
  const scope = parseArg("scope");
  const conditions = parseArg("conditions");
  const expiryDaysRaw = parseArg("expiry-days");
  const imageDigestsRaw = parseArg("image-digests");
  const notes = parseArg("notes") || "Verified test suites, operational drills, and constitutional gates.";

  if (!signer || signer.length < 3 || /^(auto|ci|bot|system|agent)$/i.test(signer)) {
    console.error('ERROR: Explicit named human signer is required (e.g. --signer="Vishwajeet Singh" --role="Release Lead" --decision=CONDITIONAL_GO --scope="uk-legal-pilot" --conditions="Pilot cohort only" --expiry-days=14).');
    process.exit(1);
  }

  if (!decisionRaw || !VALID_DECISIONS.includes(decisionRaw)) {
    console.error("ERROR: Explicit --decision is required: GO | CONDITIONAL_GO | NO_GO.");
    process.exit(1);
  }

  if (!scope || scope.trim().length < 3) {
    console.error('ERROR: Explicit scope is required (e.g. --scope="uk-legal-pilot").');
    process.exit(1);
  }

  if (decisionRaw === "CONDITIONAL_GO" && (!conditions || conditions.trim().length < 5)) {
    console.error('ERROR: --decision=CONDITIONAL_GO requires explicit --conditions="..." describing the pilot conditions.');
    process.exit(1);
  }

  const expiryDays = expiryDaysRaw ? Number(expiryDaysRaw) : 14;
  if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 90) {
    console.error("ERROR: --expiry-days must be an integer between 1 and 90.");
    process.exit(1);
  }

  let imageDigests: Record<string, string> | null = null;
  if (imageDigestsRaw) {
    try {
      imageDigests = JSON.parse(imageDigestsRaw);
    } catch {
      console.error("ERROR: --image-digests must be valid JSON.");
      process.exit(1);
    }
  }

  const evidencePath = path.resolve(__dirname, "../../evidence/release-dossier.json");
  const frontendPath = path.resolve(__dirname, "../../frontend/public/release-dossier.json");
  const signoffPath = path.resolve(__dirname, "../../evidence/dossier-signoff.json");

  if (!fs.existsSync(evidencePath)) {
    console.error("ERROR: Release dossier not found. Run `npm --prefix backend run build-dossier` first.");
    process.exit(1);
  }

  const dossier = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  const failingGates =
    dossier.decision?.outcome === "BLOCKED_FAILING_GATES" ||
    dossier.status === "BLOCKED" ||
    !(typeof dossier.defects?.p0FailedSuites === "number" && dossier.defects.p0FailedSuites === 0);
  if (decisionRaw !== "NO_GO" && failingGates) {
    console.error("ERROR: Cannot sign GO or CONDITIONAL_GO on a dossier with failing verification gates.");
    process.exit(1);
  }

  const dossierHash = dossier.signOff?.dossierHash;
  const commitSha = dossier.commitSha;
  if (!dossierHash || !commitSha) {
    console.error("ERROR: Dossier missing cryptographic dossierHash or commitSha. Rebuild dossier first.");
    process.exit(1);
  }

  // The stored hash is only what the build claimed; the signer signs the content in front of them
  if (!dossierUnchanged(dossier)) {
    console.error("ERROR: Dossier content does not match its dossierHash (edited after it was built). Rebuild dossier first.");
    process.exit(1);
  }

  // G-27: Refuse signing a stale dossier whose commitSha no longer matches HEAD
  const currentHead = getCurrentGitSha();
  if (currentHead && currentHead !== commitSha && !process.argv.includes("--allow-detached-sha")) {
    console.error(
      `ERROR: Stale dossier commitSha (${commitSha}) does not match current git HEAD (${currentHead}). ` +
        "Commit staging evidence and human governance sign-offs FIRST, rebuild dossier at that final HEAD (`npm --prefix backend run build-dossier`), then run `sign-dossier`."
    );
    process.exit(1);
  }

  // G-27: Refuse GO / CONDITIONAL_GO when uncommitted code/config changes exist outside evidence/
  if (decisionRaw !== "NO_GO" && !process.argv.includes("--allow-dirty-tree")) {
    const dirtySourceFiles = getDirtySourceFiles();
    if (dirtySourceFiles.length > 0) {
      console.error(
        `ERROR: Uncommitted non-evidence changes detected (${dirtySourceFiles.slice(0, 5).join(", ")}${dirtySourceFiles.length > 5 ? ", ..." : ""}). ` +
          "Commit evidence/governance changes (never code after staging run), rebuild dossier at final HEAD, then run `sign-dossier`."
      );
      process.exit(1);
    }
  }

  const dossierDigests = dossier.system?.imageDigests ?? null;
  if (
    imageDigests &&
    dossierDigests &&
    (imageDigests.backend !== dossierDigests.backend || imageDigests.frontend !== dossierDigests.frontend)
  ) {
    console.error("ERROR: --image-digests does not match dossier.system.imageDigests. Rebuild dossier with ABATE_IMAGE_DIGESTS first.");
    process.exit(1);
  }
  const boundDigests = imageDigests ?? dossierDigests;
  if (decisionRaw !== "NO_GO" && (!boundDigests || !boundDigests.backend || !boundDigests.frontend)) {
    console.error('ERROR: GO / CONDITIONAL_GO sign-off requires pinned backend and frontend image digests (set ABATE_IMAGE_DIGESTS when building dossier or pass --image-digests=\'{"backend":"sha256:...","frontend":"sha256:..."}\').');
    process.exit(1);
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiryDays * 24 * 60 * 60 * 1000).toISOString();
  const nextStatus = decisionRaw === "NO_GO" ? "REJECTED_NO_GO" : "RATIFIED";
  const resolvedConditions =
    conditions?.trim() ||
    (decisionRaw === "NO_GO"
      ? "Release withheld by Release Authority."
      : "Scoped pilot authorization bound to commit SHA and container image digests.");

  const signOffRecord = {
    schema: "abate.dossier-signoff.v1",
    status: nextStatus,
    decision: decisionRaw,
    signedBy: signer,
    role,
    scope: scope.trim(),
    conditions: resolvedConditions,
    commitSha,
    imageDigests: boundDigests,
    signedAt: now.toISOString(),
    expiresAt,
    dossierHash,
    notes
  };

  fs.writeFileSync(signoffPath, JSON.stringify(signOffRecord, null, 2) + "\n");

  dossier.status = nextStatus;
  dossier.decision = {
    ...dossier.decision,
    outcome: decisionRaw,
    rationale: `${decisionRaw} signed by ${signer} (${role}) against commit ${commitSha} and dossierHash ${dossierHash.slice(0, 12)}...`
  };
  dossier.signOff = signOffRecord;

  fs.writeFileSync(evidencePath, JSON.stringify(dossier, null, 2) + "\n");
  if (fs.existsSync(path.dirname(frontendPath))) {
    fs.writeFileSync(frontendPath, JSON.stringify(dossier, null, 2) + "\n");
  }

  console.log(`✔ Release Dossier ${nextStatus} (${decisionRaw}) by ${signer} (${role})`);
  console.log(`  Commit SHA:   ${commitSha}`);
  console.log(`  Dossier Hash: ${dossierHash}`);
  console.log(`  Expires At:   ${expiresAt}`);
  console.log(`  Sign-off artifact: ${signoffPath}`);
}

main();

