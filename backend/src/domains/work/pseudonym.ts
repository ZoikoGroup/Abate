// backend/src/domains/work/pseudonym.ts
import { createHmac, hkdfSync } from "node:crypto";

export const DEFAULT_PSEUDONYM_KEY_VERSION = "v1";

export function activePseudonymKeyVersion(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.PSEUDONYM_KEY_VERSION || DEFAULT_PSEUDONYM_KEY_VERSION).trim();
  return /^[a-z0-9_-]{1,16}$/i.test(raw) ? raw : DEFAULT_PSEUDONYM_KEY_VERSION;
}

/**
 * Cryptographic per-tenant key derivation (HKDF-SHA256) from the master PSEUDONYM_SECRET,
 * tenantId, and keyVersion, ensuring strong key separation so the same person in two tenants
 * can never share a pseudonym or tombstone digest, and master-key rotations remain version-traceable.
 */
export function deriveTenantPseudonymKey(
  masterSecret: string,
  tenantId: string,
  keyVersion: string = activePseudonymKeyVersion()
): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(masterSecret, "utf-8"),
      Buffer.from(tenantId, "utf-8"),
      Buffer.from(`abate:tenant-pseudonym:${keyVersion}`, "utf-8"),
      32
    )
  );
}

export function deriveLegacyUnversionedPseudonym(
  tenantSecret: string | Buffer,
  sourceSubjectRef: string
): string {
  const key = typeof tenantSecret === "string" ? Buffer.from(tenantSecret, "utf-8") : tenantSecret;
  return createHmac("sha256", key)
    .update(sourceSubjectRef.normalize("NFC"))
    .digest("base64url");
}

/**
 * Tenant-scoped versioned pseudonym derivation (`<keyVersion>:<base64url-hmac>`).
 * Uses HMAC-SHA256 with a per-tenant HKDF-derived key so that:
 * 1. The same person in two different tenants has completely unrelated pseudonyms.
 * 2. Each pseudonym carries its key version so master-key rotation can map old to new.
 * 3. Identifiable workforce keys are never stored in the work-state ledger.
 */
export function derivePseudonym(
  tenantSecret: string | Buffer,
  sourceSubjectRef: string,
  keyVersion: string = activePseudonymKeyVersion()
): string {
  const mac = deriveLegacyUnversionedPseudonym(tenantSecret, sourceSubjectRef);
  return `${keyVersion}:${mac}`;
}

export function parsePseudonymVersion(
  pseudonym: string
): { version: string; digest: string; legacyUnversioned: boolean } | null {
  if (!pseudonym || !pseudonym.trim()) return null;
  const idx = pseudonym.indexOf(":");
  if (idx < 0) {
    // Pre-change unversioned rows and seeded demo fixtures are treated as v1.
    return { version: DEFAULT_PSEUDONYM_KEY_VERSION, digest: pseudonym, legacyUnversioned: true };
  }
  if (idx === 0 || idx === pseudonym.length - 1) return null;
  return { version: pseudonym.slice(0, idx), digest: pseudonym.slice(idx + 1), legacyUnversioned: false };
}

/**
 * Derives all active pseudonyms for a subject in a tenant, including:
 * - the current versioned pseudonym (`<curVer>:<mac>`),
 * - the pre-change unversioned `v1` pseudonym (`<mac>`) whenever `v1` is current or previous,
 * - the previous versioned pseudonym (`<prevVer>:<mac>`) during a zero-downtime rotation window.
 */
export function deriveAllPseudonymsForSubject(
  cfg: {
    pseudonymSecret: string;
    pseudonymKeyVersion?: string;
    pseudonymSecretPrevious?: string;
    pseudonymKeyVersionPrevious?: string;
  },
  tenantId: string,
  sourceSubjectRef: string
): string[] {
  const curVer = (cfg.pseudonymKeyVersion || activePseudonymKeyVersion()).trim() || DEFAULT_PSEUDONYM_KEY_VERSION;
  const curKey = deriveTenantPseudonymKey(cfg.pseudonymSecret, tenantId, curVer);
  const out = [derivePseudonym(curKey, sourceSubjectRef, curVer)];

  if (curVer === DEFAULT_PSEUDONYM_KEY_VERSION) {
    const legacy = deriveLegacyUnversionedPseudonym(curKey, sourceSubjectRef);
    if (!out.includes(legacy)) out.push(legacy);
  }

  if (cfg.pseudonymSecretPrevious && cfg.pseudonymSecretPrevious.trim()) {
    const prevVer = (cfg.pseudonymKeyVersionPrevious || (curVer === "v1" ? "v0" : "v1")).trim();
    const prevKey = deriveTenantPseudonymKey(cfg.pseudonymSecretPrevious.trim(), tenantId, prevVer);
    const prevPsn = derivePseudonym(prevKey, sourceSubjectRef, prevVer);
    if (!out.includes(prevPsn)) out.push(prevPsn);
    if (prevVer === DEFAULT_PSEUDONYM_KEY_VERSION) {
      const legacyPrev = deriveLegacyUnversionedPseudonym(prevKey, sourceSubjectRef);
      if (!out.includes(legacyPrev)) out.push(legacyPrev);
    }
  }
  return out;
}

