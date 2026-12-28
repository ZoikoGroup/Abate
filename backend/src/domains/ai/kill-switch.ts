// backend/src/domains/ai/kill-switch.ts
import { Tx } from "../../platform/db/with-tenant";
import { AppError } from "../../platform/errors";

export interface KillSwitchRecord {
  scope: string;
  active: boolean;
  changed_by: string | null;
  changed_at: string;
  reason?: string | null;
}

// A switch set with an expiry stops applying when it passes, so `active` means "in effect now"
export async function getKillSwitches(tx: Tx, now: Date = new Date()): Promise<KillSwitchRecord[]> {
  const res = await tx.q("SELECT * FROM ai_kill_switch");
  return res.rows.map((r: any) => ({
    ...r,
    active: Boolean(r.active) && (!r.expires_at || new Date(r.expires_at) > now)
  }));
}

/**
 * Lower-cased scopes that are in effect. Switches were saved in mixed case (`use_case:EXPLAIN_RELEASE`) while the
 * runtime asks in lower case, so case is ignored and the latest instruction for a scope wins.
 */
export function activeScopes(switches: KillSwitchRecord[]): Set<string> {
  const latest = new Map<string, KillSwitchRecord>();
  for (const s of switches) {
    const key = s.scope.toLowerCase();
    const seen = latest.get(key);
    if (!seen || new Date(s.changed_at) >= new Date(seen.changed_at)) latest.set(key, s);
  }
  return new Set([...latest].filter(([, s]) => s.active).map(([key]) => key));
}

export async function isKillSwitchActive(tx: Tx, scope: string): Promise<boolean> {
  return activeScopes(await getKillSwitches(tx)).has(scope.toLowerCase());
}

export async function assertNoKillSwitch(tx: Tx, scopes: string[]): Promise<void> {
  // Always check global switch 'all_ai' first
  const allScopes = Array.from(new Set([...scopes, "all_ai"]));
  const active = activeScopes(await getKillSwitches(tx));
  for (const s of allScopes) {
    if (active.has(s.toLowerCase())) {
      throw new AppError("UNAVAILABLE", `AI assistance is disabled by kill switch (${s}). You can continue manually.`);
    }
  }
}

export async function setKillSwitch(
  tx: Tx,
  scope: string,
  active: boolean,
  changedBy: string,
  reason?: string | null
): Promise<KillSwitchRecord> {
  const now = new Date().toISOString();
  const normalizedReason = reason ? reason.trim() : null;
  await tx.q(
    `INSERT INTO ai_kill_switch (scope, active, changed_by, changed_at, reason)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (scope) DO UPDATE SET active = EXCLUDED.active, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at, reason = EXCLUDED.reason, expires_at = NULL`,
    [scope, active, changedBy, now, normalizedReason]
  );
  return {
    scope,
    active,
    changed_by: changedBy,
    changed_at: now,
    reason: normalizedReason
  };
}

