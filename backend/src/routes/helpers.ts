// backend/src/routes/helpers.ts
// Shared HTTP request helpers used across mounted Express route modules.
import type { Request } from "express";
import { AppError } from "../platform/errors";
import { checkPgHealth } from "../platform/db/with-tenant";

export function parseLimit(req: Request, def: number, max: number): number {
  const rawVal = req.query.limit;
  if (rawVal === undefined || rawVal === "") return def;
  const rawStr = Array.isArray(rawVal) ? String(rawVal[0] ?? "") : String(rawVal);
  if (!/^\d+$/.test(rawStr.trim())) {
    throw new AppError("VALIDATION", "Query parameter 'limit' must be a positive integer.");
  }
  const raw = Number(rawStr.trim());
  if (!Number.isInteger(raw) || raw <= 0) {
    throw new AppError("VALIDATION", "Query parameter 'limit' must be a positive integer.");
  }
  return Math.min(raw, max);
}

export function parseOptionalIsoTimestamp(raw: unknown, paramName: string): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const val = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw);
  const parsed = Date.parse(val);
  if (!Number.isFinite(parsed)) {
    throw new AppError("VALIDATION", `Query parameter '${paramName}' must be an ISO 8601 timestamp.`);
  }
  return parsed;
}

export function getHeader(req: Request, name: string): string | null {
  const val = req.headers[name.toLowerCase()];
  if (!val) return null;
  return Array.isArray(val) ? val[0] ?? null : val;
}

export async function checkPgHealthSafe(): Promise<boolean> {
  try {
    return await checkPgHealth();
  } catch {
    return false;
  }
}

export function parseAt(raw: unknown): Date | undefined {
  if (raw === undefined) return undefined;
  const at = new Date(String(raw));
  if (Number.isNaN(at.getTime())) {
    throw new AppError("VALIDATION", "Query parameter 'at' must be an ISO 8601 timestamp.");
  }
  return at;
}
