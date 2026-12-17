// frontend/src/components/Tabs/workspace/workspaceHelpers.ts
// Pure helper utilities for Stage 4 Workspace screens (kept separate from .tsx components for Fast Refresh / oxlint).
import type { Connection, IngestReceipt, Organization } from "../../../api/client";

export type OverallQualityState = "VALID" | "PARTIAL" | "STALE" | "INSUFFICIENT_DATA" | "NOT_APPLICABLE";
export type ReceiptOutcome = "ACCEPTED" | "DUPLICATE_REPLAY" | "PARTIAL_REJECTED" | "CONFLICTED" | "NO_NEW_DATA";

export function healthTone(health: Connection["health"]): "success" | "warning" | "coral" | "neutral" {
  switch (health) {
    case "FRESH":
      return "success";
    case "DELAYED":
      return "warning";
    case "STALE":
      return "coral";
    default:
      return "neutral";
  }
}

export function stateTone(state: Connection["state"]): "success" | "warning" | "danger" | "neutral" {
  if (state === "ACTIVE" || state === "RESUMED") return "success";
  if (state === "PAUSED" || state === "SUSPENDED") return "warning";
  if (state === "DISCONNECTED" || state === "REVOKED") return "danger";
  return "neutral";
}

export function deriveFreshnessQuality(
  connections: Connection[],
  staleCorrections: number,
  canInspectIngestion: boolean
): { state: OverallQualityState; summary: string } {
  if (!canInspectIngestion) {
    return { state: "NOT_APPLICABLE", summary: "Connector freshness requires ingestion read permission." };
  }
  if (connections.length === 0) {
    return { state: "INSUFFICIENT_DATA", summary: "No active source connections configured yet. Missing data is not zero activity." };
  }
  const staleCount = connections.filter((c) => c.health === "STALE").length;
  const delayedCount = connections.filter((c) => c.health === "DELAYED").length;
  const neverSynced = connections.filter((c) => c.health === "NEVER_SYNCED").length;
  if (staleCount > 0 || staleCorrections > 0) {
    return {
      state: "STALE",
      summary: `${staleCount} stale connector(s), ${staleCorrections} unacknowledged correction(s). Downstream releases may require refresh.`
    };
  }
  if (delayedCount > 0 || neverSynced > 0) {
    return {
      state: "PARTIAL",
      summary: `${delayedCount} delayed and ${neverSynced} never-synced connector(s). Do not treat delayed feeds as reduced workload.`
    };
  }
  return { state: "VALID", summary: `All ${connections.length} configured connector(s) are reporting within expected cadence.` };
}

export function classifyReceiptOutcome(r: IngestReceipt): ReceiptOutcome {
  if (r.conflicted > 0) return "CONFLICTED";
  if (r.rejected > 0) return "PARTIAL_REJECTED";
  if (r.accepted === 0 && r.duplicate > 0) return "DUPLICATE_REPLAY";
  if (r.accepted === 0 && r.duplicate === 0 && r.rejected === 0) return "NO_NEW_DATA";
  return "ACCEPTED";
}

export interface OrgTreeNode {
  org: Organization;
  depth: number;
}

export function buildOrgHierarchy(orgs: Organization[]): OrgTreeNode[] {
  const byParent = new Map<string | null, Organization[]>();
  const ids = new Set(orgs.map((o) => o.id));
  for (const org of orgs) {
    const parentKey = org.parent_id && ids.has(org.parent_id) ? org.parent_id : null;
    const list = byParent.get(parentKey) || [];
    list.push(org);
    byParent.set(parentKey, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }
  const out: OrgTreeNode[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const org of byParent.get(parentId) || []) {
      if (visited.has(org.id)) continue;
      visited.add(org.id);
      out.push({ org, depth });
      walk(org.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const org of orgs) {
    if (!visited.has(org.id)) out.push({ org, depth: 0 });
  }
  return out;
}
