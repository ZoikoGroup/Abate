// backend/src/platform/rate-limit.ts
// Completion Plan Section 6 / G-18 / T-15:
// Per-tenant, per-actor, and per-IP rate limiting with stricter tiers on AI, exports, and ingestion.
// Returns HTTP 429 RATE_LIMITED with Retry-After header and requestId.

import crypto from "node:crypto";
import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { loadConfig } from "./config";
import { recordRateLimitHit } from "./monitoring";
import { readCookieFromHeader, SESSION_COOKIE_NAME } from "./oidc";
import { appPool, checkPgHealth, withWorker } from "./db/with-tenant";

export type RateLimitTier = "default" | "ai" | "export" | "ingest";

export interface RateLimitConfig {
  enabled: boolean;
  windowMs: number;
  tenantDefaultPerMin: number;
  actorDefaultPerMin: number;
  ipDefaultPerMin: number;
  tierLimits: Record<"ai" | "export" | "ingest", number>;
}

interface WindowBucket {
  start: number;
  count: number;
}

const buckets = new Map<string, WindowBucket>();
let runtimeOverride: Partial<RateLimitConfig> | null = null;

setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [k, b] of buckets) {
    if (b.start < cutoff) buckets.delete(k);
  }
}, 60_000).unref();

export function setRateLimitOverridesForTest(override: Partial<RateLimitConfig> | null): void {
  runtimeOverride = override;
  buckets.clear();
}

export function resetRateLimitBuckets(): void {
  buckets.clear();
}

export function resolveRateLimitConfig(): RateLimitConfig {
  const cfg = loadConfig();
  const isDev = cfg.appEnv === "local" || cfg.appEnv === "test";
  const envDefault = Number(process.env.RATE_LIMIT_PER_MIN || 0);
  const enabled = runtimeOverride?.enabled ?? (envDefault > 0 || !isDev);

  const baseIp = runtimeOverride?.ipDefaultPerMin ?? (envDefault || (isDev ? 0 : 600));
  const tenantDefaultPerMin = runtimeOverride?.tenantDefaultPerMin ?? (Number(process.env.RATE_LIMIT_TENANT_PER_MIN) || (isDev ? baseIp : 300));
  const actorDefaultPerMin = runtimeOverride?.actorDefaultPerMin ?? (Number(process.env.RATE_LIMIT_ACTOR_PER_MIN) || (isDev ? baseIp : 120));

  return {
    enabled,
    windowMs: runtimeOverride?.windowMs ?? 60_000,
    tenantDefaultPerMin,
    actorDefaultPerMin,
    ipDefaultPerMin: baseIp,
    tierLimits: {
      ai: runtimeOverride?.tierLimits?.ai ?? (Number(process.env.RATE_LIMIT_AI_PER_MIN) || 30),
      export: runtimeOverride?.tierLimits?.export ?? (Number(process.env.RATE_LIMIT_EXPORT_PER_MIN) || 20),
      ingest: runtimeOverride?.tierLimits?.ingest ?? (Number(process.env.RATE_LIMIT_INGEST_PER_MIN) || 60)
    }
  };
}

export function classifyRateLimitTier(path: string): RateLimitTier {
  if (path.startsWith("/api/v2/ai/")) return "ai";
  if (path.includes("/export.csv") || path.startsWith("/api/v2/evidence-packages") || path.endsWith("/evidence-package")) return "export";
  if (path.startsWith("/api/v2/connectors/")) return "ingest";
  return "default";
}

function extractActorHints(req: Request): { tenantId?: string; actorSubject?: string } {
  const auth = req.headers.authorization;
  let rawToken: string | null = null;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    rawToken = auth.slice(7);
  } else {
    rawToken = readCookieFromHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  }
  if (rawToken) {
    const decoded = jwt.decode(rawToken) as Record<string, unknown> | null;
    if (decoded && typeof decoded === "object") {
      const tenantId = typeof decoded.tenant_id === "string" ? decoded.tenant_id : undefined;
      const actorSubject = typeof decoded.sub === "string" ? decoded.sub : undefined;
      return { tenantId, actorSubject };
    }
  }
  return {};
}

async function consumePgBucket(
  key: string,
  limit: number,
  windowMs: number,
  now: number
): Promise<{ allowed: boolean; retryAfterSec: number } | null> {
  if (limit <= 0 || !appPool) return null;
  const usePg = await checkPgHealth().catch(() => false);
  if (!usePg) return null;

  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + windowMs).toISOString();
  try {
    const res = await appPool.query(
      `INSERT INTO rate_limit_bucket (bucket_key, window_start, hit_count, expires_at)
       VALUES ($1, $2::timestamptz, 1, $3::timestamptz)
       ON CONFLICT (bucket_key) DO UPDATE
         SET window_start = CASE WHEN rate_limit_bucket.expires_at <= $2::timestamptz THEN $2::timestamptz ELSE rate_limit_bucket.window_start END,
             hit_count = CASE WHEN rate_limit_bucket.expires_at <= $2::timestamptz THEN 1 ELSE rate_limit_bucket.hit_count + 1 END,
             expires_at = CASE WHEN rate_limit_bucket.expires_at <= $2::timestamptz THEN $3::timestamptz ELSE rate_limit_bucket.expires_at END
       RETURNING hit_count, expires_at`,
      [key, nowIso, expiresIso]
    );
    const row = res.rows[0];
    if (!row) return null;
    const hitCount = Number(row.hit_count || 0);
    if (hitCount > limit) {
      const expMs = new Date(row.expires_at).getTime();
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((expMs - now) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  } catch {
    return null;
  }
}

function consumeBucket(key: string, limit: number, windowMs: number, now: number): { allowed: boolean; retryAfterSec: number } {
  if (limit <= 0) return { allowed: true, retryAfterSec: 0 };
  let b = buckets.get(key);
  if (!b || now - b.start >= windowMs) {
    b = { start: now, count: 0 };
    buckets.set(key, b);
  }
  b.count++;
  if (b.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((b.start + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Keyed hash for IP addresses and actor subjects (emails/subs) before persistence in rate_limit_bucket
 * so raw network or identity data is never stored in bucket_key.
 */
export function hashRateLimitKey(raw: string, secret: string = loadConfig().pseudonymSecret): string {
  return crypto.createHmac("sha256", secret).update(`rl:${raw}`).digest("hex").slice(0, 32);
}

/**
 * Deletes expired rate_limit_bucket rows (called by worker scheduled job `rate_limit_prune`).
 * Uses abate_worker (granted DELETE in migration 0106) when PostgreSQL is active; also sweeps in-memory buckets.
 */
export async function pruneExpiredRateLimitBuckets(nowMs: number = Date.now()): Promise<{ prunedPg: number; prunedMemory: number }> {
  const cutoff = nowMs - 120_000;
  let prunedMemory = 0;
  for (const [k, b] of buckets) {
    if (b.start < cutoff) {
      buckets.delete(k);
      prunedMemory++;
    }
  }

  let prunedPg = 0;
  if (await checkPgHealth().catch(() => false)) {
    const res = await withWorker(async (tx) =>
      tx.q(`DELETE FROM rate_limit_bucket WHERE expires_at <= $1::timestamptz`, [new Date(nowMs).toISOString()])
    );
    prunedPg = res.rowCount ?? 0;
  }
  return { prunedPg, prunedMemory };
}

export function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const rl = resolveRateLimitConfig();
  if (!rl.enabled) return next();

  const cfg = loadConfig();
  const now = Date.now();
  const tier = classifyRateLimitTier(req.path);
  const { tenantId, actorSubject } = extractActorHints(req);

  const checks: Array<{ key: string; limit: number }> = [];

  if (tenantId) {
    const tenantLimit = tier === "default" ? rl.tenantDefaultPerMin : Math.min(rl.tenantDefaultPerMin, rl.tierLimits[tier]);
    checks.push({ key: `tenant:${tenantId}:${tier}`, limit: tenantLimit });
  }
  if (actorSubject) {
    const actorLimit = tier === "default" ? rl.actorDefaultPerMin : Math.min(rl.actorDefaultPerMin, rl.tierLimits[tier]);
    const actorHash = hashRateLimitKey(`${tenantId || "anon"}:${actorSubject.trim().toLowerCase()}`, cfg.pseudonymSecret);
    checks.push({ key: `actor:${actorHash}:${tier}`, limit: actorLimit });
  }
  if (!tenantId && !actorSubject && rl.ipDefaultPerMin > 0) {
    const ipHash = hashRateLimitKey(String(req.ip || "unknown").replace(/^::ffff:/, ""), cfg.pseudonymSecret);
    checks.push({ key: `ip:${ipHash}:${tier}`, limit: rl.ipDefaultPerMin });
  }

  const preferPgStore =
    process.env.RATE_LIMIT_STORE === "pg" ||
    (process.env.RATE_LIMIT_STORE !== "memory" && (cfg.appEnv === "staging" || cfg.appEnv === "production"));

  if (preferPgStore) {
    void (async () => {
      for (const c of checks) {
        const pgRes = await consumePgBucket(c.key, c.limit, rl.windowMs, now);
        const resCheck = pgRes ?? consumeBucket(c.key, c.limit, rl.windowMs, now);
        if (!resCheck.allowed) {
          recordRateLimitHit();
          res.setHeader("Retry-After", String(resCheck.retryAfterSec));
          res.status(429).json({
            code: "RATE_LIMITED",
            message: "Too many requests. Slow down and retry.",
            requestId: res.locals?.requestId
          });
          return;
        }
      }
      next();
    })();
    return;
  }

  for (const c of checks) {
    const resCheck = consumeBucket(c.key, c.limit, rl.windowMs, now);
    if (!resCheck.allowed) {
      recordRateLimitHit();
      res.setHeader("Retry-After", String(resCheck.retryAfterSec));
      res.status(429).json({
        code: "RATE_LIMITED",
        message: "Too many requests. Slow down and retry.",
        requestId: res.locals?.requestId
      });
      return;
    }
  }

  next();
}
