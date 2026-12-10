// backend/src/domains/lifecycle/entitlement.ts
import { Entitlements, PolicyResolution, CommercialDecision } from "../../contracts/governance";
import type { Tx } from "../../platform/db/with-tenant";

/**
 * Essential lifecycle features that can NEVER be blocked by commercial downgrades or suspension.
 * PDF Page 4: "Downgrades cannot bypass rights, retention or evidence handling.
 * Lab: suspend an optional paid feature -> deletion/rights/export-of-own-evidence still work."
 */
const INVIOLABLE_LIFECYCLE_FEATURES = new Set([
  "lifecycle.erase",
  "lifecycle.holds",
  "lifecycle.retention",
  "evidence.export",
  "evidence.verify",
  "EVIDENCE_EXPORT",
  "EVIDENCE_VERIFY"
]);

/** Canonical alias map so both dotted domain keys and uppercase UI/admin keys resolve identically. */
const FEATURE_ALIASES: Record<string, string[]> = {
  "INTERVENTION_APPROVAL": ["INTERVENTION_APPROVAL", "control.approve"],
  "control.approve": ["control.approve", "INTERVENTION_APPROVAL"],
  "EVIDENCE_EXPORT": ["EVIDENCE_EXPORT", "evidence.export"],
  "evidence.export": ["evidence.export", "EVIDENCE_EXPORT"],
  "AI_EXPLANATION": ["AI_EXPLANATION", "ai.explain"],
  "ai.explain": ["ai.explain", "AI_EXPLANATION"],
  "EXTERNAL_ACTION": ["EXTERNAL_ACTION", "actions.dispatch"],
  "actions.dispatch": ["actions.dispatch", "EXTERNAL_ACTION"]
};

function featureVariants(feature: string): string[] {
  return FEATURE_ALIASES[feature] || [feature];
}

/**
 * featureAllowed: Enforces the Commercial Entitlement AND Policy Permission Model (Playbook B5 §4).
 * Both gates are required:
 *   can(feature) = entitlements.has(feature) && policy.permits(feature)
 *
 * Invariants:
 * 1. Upgrades cannot buy lower privacy thresholds (privacyProfile and metricDefinitions have no entitlement input).
 * 2. Downgrades cannot bypass rights, retention or evidence handling.
 * 3. Commercial lifecycle is separate from tenant processing state and jurisdiction activation.
 */
export function featureAllowed(
  feature: string,
  ent: Entitlements,
  policy: PolicyResolution
): CommercialDecision {
  const variants = featureVariants(feature);
  // Inviolable features are always commercially entitled
  const isLifecycleEssential = variants.some((v) => INVIOLABLE_LIFECYCLE_FEATURES.has(v));

  // 1. Check Commercial Entitlement
  const isSuspended = variants.some((v) => ent.suspendedFeatures.includes(v));
  const isIncluded = variants.some((v) => ent.features.includes(v));
  const hasEntitlement = isLifecycleEssential || (isIncluded && !isSuspended);

  if (!hasEntitlement) {
    return { allowed: false, reason: "NOT_ENTITLED" };
  }

  // 2. Check Legal / Policy Permission
  const COMPLIANCE_GATED_FEATURES = new Set([
    "control.approve",
    "control.verify",
    "hazard.manage",
    "INTERVENTION_APPROVAL"
  ]);
  const isComplianceFeature =
    variants.some((v) => COMPLIANCE_GATED_FEATURES.has(v)) || feature.startsWith("compliance.");
  const isRestrictedByPolicy =
    variants.some((v) => policy.restricted.includes(v)) ||
    policy.ambiguous ||
    (!isLifecycleEssential && isComplianceFeature && policy.restricted.length > 0);
  if (isRestrictedByPolicy) {
    return { allowed: false, reason: "POLICY_RESTRICTED" };
  }

  return { allowed: true };
}

/**
 * Default synthetic entitlements for tenants
 */
export function getDefaultEntitlements(_tenantId: string): Entitlements {
  return {
    tier: "ENTERPRISE",
    features: [
      "org.create",
      "ingest.batch",
      "analytics.query",
      "hazard.manage",
      "control.approve",
      "control.verify",
      "INTERVENTION_APPROVAL",
      "evidence.export",
      "EVIDENCE_EXPORT",
      "evidence.verify",
      "AI_EXPLANATION",
      "ai.explain",
      "EXTERNAL_ACTION",
      "actions.dispatch",
      "lifecycle.retention",
      "lifecycle.holds",
      "lifecycle.erase"
    ],
    suspendedFeatures: []
  };
}

/**
 * Loads effective tenant entitlements by overlaying persisted tenant_entitlement rows
 * (managed by Super Admin) onto default entitlements. Falls back gracefully if table is absent.
 */
export async function loadTenantEntitlements(tx: Tx): Promise<Entitlements> {
  const base = getDefaultEntitlements(tx.tenantId);
  const features = new Set<string>(base.features);
  const suspended = new Set<string>(base.suspendedFeatures);
  try {
    const res = await tx.q(
      `SELECT feature_key, enabled FROM tenant_entitlement WHERE tenant_id = $1`,
      [tx.tenantId]
    );
    for (const row of res.rows || []) {
      const key = String(row.feature_key || "").trim();
      if (!key) continue;
      const variants = featureVariants(key);
      if (row.enabled === false) {
        for (const v of variants) {
          if (!INVIOLABLE_LIFECYCLE_FEATURES.has(v)) {
            suspended.add(v);
          }
        }
      } else if (row.enabled === true) {
        for (const v of variants) {
          features.add(v);
          suspended.delete(v);
        }
      }
    }
  } catch {
    // Graceful fallback when role or in-memory fixture has no tenant_entitlement rows
  }
  return {
    tier: base.tier,
    features: Array.from(features),
    suspendedFeatures: Array.from(suspended)
  };
}
