// backend/src/contracts/release.ts
import { z } from "zod";

export const ReleaseClassEnum = z.enum(["CLASS_A", "CLASS_B", "CLASS_C"]);
export type ReleaseClass = z.infer<typeof ReleaseClassEnum>;

const FlexibleDateTime = z.string().transform((val) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return `${val}T00:00:00.000Z`;
  }
  return val;
}).pipe(z.string().datetime());

export const SemanticQueryV1 = z.object({
  metricId: z.string().min(1),
  metricVersion: z.number().int().min(1).default(1),
  cohortRef: z.string().min(1),
  periodStart: FlexibleDateTime,
  periodEnd: FlexibleDateTime,
  releaseClass: ReleaseClassEnum.default("CLASS_B")
}).strict();

export type SemanticQuery = z.infer<typeof SemanticQueryV1>;

export type ReleaseView =
  | {
    status: "RELEASED";
    releaseId: string;
    plane: "A" | "B";
    metricId: string;
    metricName: string;
    version: number;
    value: number | null;
    unit: string;
    cohortRef: string;
    periodStart: string;
    periodEnd: string;
    quality: "VALID" | "PARTIAL" | "STALE" | "INSUFFICIENT_DATA" | "NOT_APPLICABLE" | "DEGRADED";
    releasedAt: string;
    freshness: "FRESH" | "SUPERSEDED" | "REVOKED";
    interpretation?: string;
    limits?: string;
    assuranceLabel: string;
  }
  | {
    status: "STALE";
    releaseId: string;
    plane?: "A" | "B";
    reason: string;
    supersededAt?: string;
    asOf?: string;
  }
  | {
    status: "UNAVAILABLE";
    code: "NOT_AVAILABLE";
    plane?: "A" | "B";
    message?: string;
  };
