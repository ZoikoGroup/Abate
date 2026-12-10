// backend/src/domains/work/pseudonym.ts
import { createHmac, hkdfSync } from "node:crypto";

/**
 * Cryptographic per-tenant key derivation (HKDF-SHA256) from the master PSEUDONYM_SECRET
 * and tenantId, ensuring strong key separation so the same person in two tenants can never
 * share a pseudonym or tombstone digest.
 */
export function deriveTenantPseudonymKey(masterSecret: string, tenantId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(masterSecret, "utf-8"),
      Buffer.from(tenantId, "utf-8"),
      Buffer.from("abate:tenant-pseudonym:v1", "utf-8"),
      32
    )
  );
}

/**
 * Tenant-scoped pseudonym derivation.
 * Uses HMAC-SHA256 with a per-tenant HKDF-derived key so that:
 * 1. The same person in two different tenants has completely unrelated pseudonyms.
 * 2. The mapping cannot be recomputed without the tenant-specific derived key.
 * 3. Identifiable workforce keys are never stored in the work-state ledger.
 */
export function derivePseudonym(tenantSecret: string | Buffer, sourceSubjectRef: string): string {
  const key = typeof tenantSecret === "string" ? Buffer.from(tenantSecret, "utf-8") : tenantSecret;
  return createHmac("sha256", key)
    .update(sourceSubjectRef.normalize("NFC"))
    .digest("base64url");
}

