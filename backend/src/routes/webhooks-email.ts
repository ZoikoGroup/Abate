// backend/src/routes/webhooks-email.ts
// Signed transactional email delivery & bounce webhook (Item 4).
// Verifies HMAC-SHA256 signature via X-Email-Webhook-Signature, updates invitation
// delivery_status / bounce_reason, and records hashed email in email_suppression on hard bounces.

import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { toErrorResponse, AppError } from "../platform/errors";
import { canonicalJson } from "../platform/canonical";
import { loadConfig } from "../platform/config";
import {
  verifyEmailWebhookSignature,
  recordMemoryEmailSuppression
} from "../platform/mailer";
import { hashInviteEmail } from "../platform/session-store";
import { withWorker, checkPgHealth } from "../platform/db/with-tenant";
import { getHeader } from "./helpers";

const EmailWebhookEventBody = z
  .object({
    eventId: z.string().min(1).max(160),
    eventType: z.enum(["DELIVERED", "BOUNCED", "FAILED"]),
    providerMessageId: z.string().min(1).max(200),
    recipientEmail: z.string().email().max(254).optional(),
    bounceReason: z.string().max(240).optional()
  })
  .strict();

const EMAIL_WEBHOOK_REPLAY_TTL_MS = 15 * 60 * 1000;
const EMAIL_WEBHOOK_MAX_SKEW_SEC = 300;
const emailWebhookSeen = new Map<string, number>();

export function clearEmailWebhookReplayCache(): void {
  emailWebhookSeen.clear();
}

function pruneEmailWebhookReplayCache(nowMs: number): void {
  for (const [k, exp] of emailWebhookSeen) {
    if (exp <= nowMs) emailWebhookSeen.delete(k);
  }
  if (emailWebhookSeen.size > 10_000) {
    const excess = emailWebhookSeen.size - 10_000;
    let removed = 0;
    for (const k of emailWebhookSeen.keys()) {
      emailWebhookSeen.delete(k);
      if (++removed >= excess) break;
    }
  }
}

/**
 * Claims a webhook replay key atomically in PostgreSQL (`email_webhook_replay`) when a DB tx
 * is provided — surviving process restarts and multiple worker replicas — or falls back to
 * the bounded in-process Map only when running on the local in-memory store.
 * Returns `true` if newly claimed, `false` if replayed.
 */
export async function claimEmailWebhookReplayKey(
  replayKey: string,
  eventId: string,
  tx?: { q: (sql: string, params?: any[]) => Promise<{ rowCount?: number | null }> }
): Promise<boolean> {
  if (tx) {
    await tx.q(`DELETE FROM email_webhook_replay WHERE expires_at <= now()`);
    const ins = await tx.q(
      `INSERT INTO email_webhook_replay (replay_key, event_id, expires_at)
       VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)
       ON CONFLICT (replay_key) DO NOTHING
       RETURNING replay_key`,
      [replayKey, eventId, String(EMAIL_WEBHOOK_REPLAY_TTL_MS)]
    );
    return (ins.rowCount || 0) > 0;
  }
  const nowMs = Date.now();
  pruneEmailWebhookReplayCache(nowMs);
  if (emailWebhookSeen.has(replayKey)) return false;
  emailWebhookSeen.set(replayKey, nowMs + EMAIL_WEBHOOK_REPLAY_TTL_MS);
  return true;
}

export function registerEmailWebhookRoutes(app: Express): void {
  app.post("/api/v2/webhooks/email-events", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const isHardened = cfg.appEnv !== "local" && cfg.appEnv !== "test";
      const secret = (process.env.EMAIL_WEBHOOK_SECRET || "").trim() || (!isHardened ? "abate-local-email-webhook-secret" : "");
      if (!secret) {
        throw new AppError("UNAUTHENTICATED", "Email webhook secret is not configured.");
      }

      const tsHeader = getHeader(req, "x-email-webhook-timestamp");
      if (isHardened && tsHeader === null) {
        throw new AppError("UNAUTHENTICATED", "Email webhook timestamp header is required.");
      }
      if (tsHeader !== null) {
        const tsSec = Number(tsHeader);
        const nowSec = Math.floor(Date.now() / 1000);
        if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > EMAIL_WEBHOOK_MAX_SKEW_SEC) {
          throw new AppError("UNAUTHENTICATED", "Email webhook timestamp is missing, malformed, or outside the allowed replay window.");
        }
      }

      const providedSig = getHeader(req, "x-email-webhook-signature");
      const rawBody = canonicalJson(req.body ?? {});
      if (!verifyEmailWebhookSignature(rawBody, providedSig, secret)) {
        throw new AppError("UNAUTHENTICATED", "Invalid or missing email webhook signature.");
      }

      const input = EmailWebhookEventBody.parse(req.body);
      const replayKey = crypto.createHash("sha256").update(`${input.eventId}:${providedSig || ""}`).digest("hex");
      const deliveryStatus = input.eventType;
      const safeBounceReason = input.bounceReason
        ? input.bounceReason.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]").slice(0, 200)
        : null;

      let suppressed = false;
      const emailHash = input.recipientEmail ? hashInviteEmail(input.recipientEmail, cfg) : null;

      let updatedInvitations = 0;
      if (await checkPgHealth()) {
        await withWorker(async (tx) => {
          const claimed = await claimEmailWebhookReplayKey(replayKey, input.eventId, tx);
          if (!claimed) {
            throw new AppError("CONFLICT", "Duplicate or replayed email webhook event rejected.");
          }
          if (deliveryStatus === "BOUNCED" && emailHash) {
            await tx.q(
              `INSERT INTO email_suppression (email_hash, reason, provider_event_id)
               VALUES ($1, $2, $3)
               ON CONFLICT (email_hash) DO NOTHING`,
              [emailHash, safeBounceReason || "HARD_BOUNCE", input.eventId]
            );
            recordMemoryEmailSuppression(emailHash, safeBounceReason || "HARD_BOUNCE", input.eventId);
            suppressed = true;
          }
          const tRes = await tx.q(
            `UPDATE tenant_invitation
             SET delivery_status = $1,
                 bounce_reason = COALESCE($2, bounce_reason),
                 delivery_updated_at = now()
             WHERE provider_message_id = $3`,
            [deliveryStatus, safeBounceReason, input.providerMessageId]
          );
          const pRes = await tx.q(
            `UPDATE platform_tenant_invite
             SET delivery_status = $1,
                 bounce_reason = COALESCE($2, bounce_reason),
                 delivery_updated_at = now()
             WHERE provider_message_id = $3`,
            [deliveryStatus, safeBounceReason, input.providerMessageId]
          );
          updatedInvitations = (tRes.rowCount || 0) + (pRes.rowCount || 0);
        });
      } else {
        const claimed = await claimEmailWebhookReplayKey(replayKey, input.eventId);
        if (!claimed) {
          throw new AppError("CONFLICT", "Duplicate or replayed email webhook event rejected.");
        }
        if (deliveryStatus === "BOUNCED" && emailHash) {
          recordMemoryEmailSuppression(emailHash, safeBounceReason || "HARD_BOUNCE", input.eventId);
          suppressed = true;
        }
      }

      res.status(200).json({
        accepted: true,
        eventId: input.eventId,
        deliveryStatus,
        updatedInvitations,
        suppressed
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });
}
