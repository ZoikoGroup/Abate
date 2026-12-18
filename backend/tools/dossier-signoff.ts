// backend/tools/dossier-signoff.ts
// Release dossier hashing and prior sign-off validation, shared by build-dossier and its tests.
//
// The dossierHash binds a human sign-off to the evidence. It must therefore cover only what the
// evidence says, never when or how fast it was produced: otherwise every rebuild (CI rebuilds on
// every run) produces a new hash and silently discards a valid sign-off.

import { canonicalJson, sha256Hex } from "../src/platform/canonical";

type Json = Record<string, any>;

function omit(obj: Json | null | undefined, keys: string[]): Json | null | undefined {
  if (!obj || typeof obj !== "object") return obj;
  const out: Json = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!keys.includes(k)) out[k] = v;
  }
  return out;
}

/**
 * The parts of the dossier that the hash covers. Drops build timestamps, run durations and
 * the SBOM file hash (the SBOM file carries its own generatedAt); the SBOM is represented by
 * contentSha256, which excludes that timestamp.
 */
export function stableDossierView(payload: Json): Json {
  const system = payload.system ?? {};
  const sbom = system.sbom
    ? { path: system.sbom.path, componentCount: system.sbom.componentCount, contentSha256: system.sbom.contentSha256 ?? null }
    : null;
  return {
    ...omit(payload, ["generatedAt"]),
    system: { ...system, sbom },
    testSuites: Array.isArray(payload.testSuites)
      ? payload.testSuites.map((s: Json) => omit(s, ["durationMs", "lastRun"]))
      : payload.testSuites,
    recoveryRehearsal: omit(payload.recoveryRehearsal, ["executedAt", "simulatedRtoMs"]),
    simulation30d: omit(payload.simulation30d, ["durationMs"])
  };
}

export function computeDossierHash(payload: Json): string {
  return sha256Hex(canonicalJson(stableDossierView(payload)));
}

/** SHA-256 of the SBOM content without its generatedAt timestamp. */
export function sbomContentSha256(sbom: Json): string {
  return sha256Hex(canonicalJson(omit(sbom, ["generatedAt"])));
}

export type PriorSignoffOutcome =
  | { kind: "RATIFIED"; signoff: Json }
  | { kind: "REJECTED_NO_GO"; signoff: Json }
  | { kind: "NONE"; invalidationReason: string | null };

/**
 * Decides whether an existing evidence/dossier-signoff.json still applies to the dossier being built.
 * - GO / CONDITIONAL_GO stays RATIFIED only while hash, commit, image digests and expiry all match and gates are green.
 * - NO_GO stays in force while it applies to the same evidence (hash, commit, digests). It does not expire:
 *   a refusal is lifted by changing the evidence, which changes the hash, or by a new sign-off.
 */
export function evaluatePriorSignoff(
  candidate: Json | null,
  ctx: { dossierHash: string; commitSha: string; imageDigests: Json | null; allGatesGreen: boolean; now?: Date }
): PriorSignoffOutcome {
  if (!candidate) return { kind: "NONE", invalidationReason: null };

  const hasSigner = typeof candidate.signedBy === "string" && candidate.signedBy.trim().length >= 3;
  const hasScope = typeof candidate.scope === "string" && candidate.scope.trim().length > 0;
  const hashMatches = candidate.dossierHash === ctx.dossierHash;
  const shaMatches = candidate.commitSha === ctx.commitSha;
  const digestsMatch = canonicalJson(candidate.imageDigests ?? null) === canonicalJson(ctx.imageDigests ?? null);
  const sameEvidence = hashMatches && shaMatches && digestsMatch;
  const mismatchReason = !hashMatches
    ? "dossierHash changed"
    : !shaMatches
      ? "commitSha changed"
      : "imageDigests changed";

  if (candidate.decision === "NO_GO") {
    if (candidate.status === "REJECTED_NO_GO" && hasSigner && sameEvidence) {
      return { kind: "REJECTED_NO_GO", signoff: candidate };
    }
    return { kind: "NONE", invalidationReason: sameEvidence ? "NO_GO signoff incomplete" : `NO_GO ${mismatchReason}` };
  }

  const validDecision = candidate.decision === "GO" || candidate.decision === "CONDITIONAL_GO";
  if (!validDecision) {
    return { kind: "NONE", invalidationReason: `signoff decision is ${candidate.decision ?? "missing"}` };
  }
  if (!sameEvidence) return { kind: "NONE", invalidationReason: mismatchReason };

  const nowMs = (ctx.now ?? new Date()).getTime();
  const expiryMs = typeof candidate.expiresAt === "string" ? Date.parse(candidate.expiresAt) : NaN;
  if (!(Number.isFinite(expiryMs) && expiryMs > nowMs)) {
    return { kind: "NONE", invalidationReason: "signoff missing valid future expiresAt" };
  }
  if (!hasScope) return { kind: "NONE", invalidationReason: "signoff missing explicit scope" };
  if (!hasSigner) return { kind: "NONE", invalidationReason: "signoff missing named signer" };
  if (candidate.status !== "RATIFIED") return { kind: "NONE", invalidationReason: `signoff status is ${candidate.status ?? "missing"}` };
  if (!ctx.allGatesGreen) return { kind: "NONE", invalidationReason: "gates not green" };

  return { kind: "RATIFIED", signoff: candidate };
}
