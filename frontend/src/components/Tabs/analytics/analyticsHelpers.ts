// frontend/src/components/Tabs/analytics/analyticsHelpers.ts
// Pure helpers for Stage 5 Analytics & Privacy Release screens (kept separate for Fast Refresh / oxlint).
import type { Organization } from "../../../api/client";

export function computeRollingWindow(days = 28, now = new Date()): { startDate: string; endDate: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - days * 86_400_000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10)
  };
}

export function defaultCohortRefForOrgs(organizations: Organization[]): string {
  if (organizations.length > 0) {
    return `org:${organizations[0].id}`;
  }
  return "";
}

export function windowDurationDays(start: string, end: string): number {
  const s = Date.parse(start.includes("T") ? start : `${start}T00:00:00.000Z`);
  const e = Date.parse(end.includes("T") ? end : `${end}T00:00:00.000Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.round((e - s) / 86_400_000);
}

export function qualityBadgeTone(
  quality: string
): "success" | "warning" | "coral" | "neutral" | "danger" {
  switch (quality) {
    case "VALID":
      return "success";
    case "PARTIAL":
    case "DEGRADED":
      return "warning";
    case "STALE":
      return "coral";
    default:
      return "neutral";
  }
}
