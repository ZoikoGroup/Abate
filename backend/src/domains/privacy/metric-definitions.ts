// backend/src/domains/privacy/metric-definitions.ts
// Phase 3: Governed Metric Definition Approval Workflow (DRAFT -> APPROVED, immutable once approved).
// Architecture Ref: ZAB-ENG-001 v1.0 / Package B3.

import crypto from "node:crypto";
import { AppError } from "../../platform/errors";

export type MetricDefinitionStatus = "DRAFT" | "APPROVED";

export interface MetricDefinitionRecord {
  id: string;
  tenantId: string;
  metricId: string;
  version: number;
  name: string;
  description: string;
  unit: string;
  minContributors: number;
  minWindowDays: number;
  status: MetricDefinitionStatus;
  definitionHash: string;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

const memMetricDefinitions = new Map<string, MetricDefinitionRecord>();

export function resetMemoryMetricDefinitions(): void {
  memMetricDefinitions.clear();
}

function ensureBuiltInBaseline(tenantId: string): MetricDefinitionRecord {
  const key = `${tenantId}:BOUNDARY_INTRUSION_SHARE:v1`;
  const existing = memMetricDefinitions.get(key);
  if (existing) return existing;
  const payload = {
    metricId: "BOUNDARY_INTRUSION_SHARE",
    version: 1,
    name: "Boundary Intrusion Share",
    description: "Cohort-level percentage of work intervals occurring outside contracted rest windows (n >= 10, window >= 28d).",
    unit: "PERCENT",
    minContributors: 10,
    minWindowDays: 28
  };
  const rec: MetricDefinitionRecord = {
    id: crypto.createHash("sha256").update(key).digest("hex").slice(0, 32),
    tenantId,
    ...payload,
    status: "APPROVED",
    definitionHash: crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    createdBy: "system",
    approvedBy: "platform_baseline",
    approvedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z"
  };
  memMetricDefinitions.set(key, rec);
  return rec;
}

export function listMetricDefinitions(tenantId: string): MetricDefinitionRecord[] {
  ensureBuiltInBaseline(tenantId);
  return Array.from(memMetricDefinitions.values())
    .filter((m) => m.tenantId === tenantId)
    .sort((a, b) => a.metricId.localeCompare(b.metricId) || b.version - a.version);
}

export function createMetricDefinitionDraft(args: {
  tenantId: string;
  actorId: string;
  metricId: string;
  name: string;
  description: string;
  unit: string;
  minContributors?: number;
  minWindowDays?: number;
}): MetricDefinitionRecord {
  const minContributors = args.minContributors ?? 10;
  const minWindowDays = args.minWindowDays ?? 28;
  if (minContributors < 10) {
    throw new AppError("VALIDATION", "Metric definitions cannot lower the constitutional contributor floor (n >= 10).");
  }
  if (minWindowDays < 28) {
    throw new AppError("VALIDATION", "Metric definitions cannot lower the minimum 28-day measurement window.");
  }
  const existingForMetric = listMetricDefinitions(args.tenantId).filter((m) => m.metricId === args.metricId);
  const nextVersion = existingForMetric.length > 0 ? Math.max(...existingForMetric.map((m) => m.version)) + 1 : 1;
  const key = `${args.tenantId}:${args.metricId}:v${nextVersion}`;
  const payload = {
    metricId: args.metricId,
    version: nextVersion,
    name: args.name.trim(),
    description: args.description.trim(),
    unit: args.unit.trim().toUpperCase(),
    minContributors,
    minWindowDays
  };
  const rec: MetricDefinitionRecord = {
    id: crypto.randomUUID(),
    tenantId: args.tenantId,
    ...payload,
    status: "DRAFT",
    definitionHash: crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    createdBy: args.actorId,
    approvedBy: null,
    approvedAt: null,
    createdAt: new Date().toISOString()
  };
  memMetricDefinitions.set(key, rec);
  return rec;
}

export function approveMetricDefinition(args: {
  tenantId: string;
  definitionId: string;
  approverId: string;
}): MetricDefinitionRecord {
  ensureBuiltInBaseline(args.tenantId);
  const found = Array.from(memMetricDefinitions.values()).find(
    (m) => m.tenantId === args.tenantId && m.id === args.definitionId
  );
  if (!found) {
    throw new AppError("NOT_FOUND", "Metric definition not found.");
  }
  if (found.status === "APPROVED") {
    throw new AppError("CONFLICT", "Metric definition is already APPROVED and immutable; create a new version instead.");
  }
  found.status = "APPROVED";
  found.approvedBy = args.approverId;
  found.approvedAt = new Date().toISOString();
  return { ...found };
}
