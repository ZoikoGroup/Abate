// backend/src/platform/dossier.ts
// Release dossier hashing, shared by the build and signing tools and by the API that reports readiness.
//
// The dossierHash binds a human sign-off to the evidence. It must therefore cover only what the
// evidence says, never when or how fast it was produced: otherwise every rebuild (CI rebuilds on
// every run) produces a new hash and silently discards a valid sign-off.

import { canonicalJson, sha256Hex } from "./canonical";

type Json = Record<string, any>;

export function omit(obj: Json | null | undefined, keys: string[]): Json | null | undefined {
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

/** True when the dossier's evidence still produces the hash recorded at build time. */
export function dossierUnchanged(dossier: Json | null | undefined): boolean {
  if (!dossier || typeof dossier !== "object") return false;
  // Added around the hashed evidence by the build and by signing
  const { status: _status, signOff, decision: _decision, ...evidence } = dossier;
  return typeof signOff?.dossierHash === "string" && computeDossierHash(evidence) === signOff.dossierHash;
}
