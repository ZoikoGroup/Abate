// backend/src/routes/webhooks-email.ts
// Signed transactional email delivery & bounce webhook (Item 4).
// Verifies HMAC-SHA256 signature via X-Email-Webhook-Signature, updates invitation
// delivery_status / bounce_reason, and records hashed email in email_suppression on hard bounces.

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

export function registerEmailWebhookRoutes(app: Express): void {
  app.post("/api/v2/webhooks/email-events", async (req: Request, res: Response) => {
    try {
      const cfg = loadConfig();
      const secret = (process.env.EMAIL_WEBHOOK_SECRET || "").trim() || (cfg.appEnv === "local" || cfg.appEnv === "test" ? "abate-local-email-webhook-secret" : "");
      if (!secret) {
        throw new AppError("UNAUTHENTICATED", "Email webhook secret is not configured.");
      }

      const providedSig = getHeader(req, "x-email-webhook-signature");
      const rawBody = canonicalJson(req.body ?? {});
      if (!verifyEmailWebhookSignature(rawBody, providedSig, secret)) {
        throw new AppError("UNAUTHENTICATED", "Invalid or missing email webhook signature.");
      }

      const input = EmailWebhookEventBody.parse(req.body);
      const deliveryStatus = input.eventType;
      const safeBounceReason = input.bounceReason
        ? input.bounceReason.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]").slice(0, 200)
        : null;

      let suppressed = false;
      const emailHash = input.recipientEmail ? hashInviteEmail(input.recipientEmail, cfg) : null;

      if (deliveryStatus === "BOUNCED" && emailHash) {
        recordMemoryEmailSuppression(emailHash, safeBounceReason || "HARD_BOUNCE", input.eventId);
        suppressed = true;
      }

      let updatedInvitations = 0;
      if (await checkPgHealth()) {
        await withWorker(async (tx) => {
          if (deliveryStatus === "BOUNCED" && emailHash) {
            await tx.q(
              `INSERT INTO email_suppression (email_hash, reason, provider_event_id)
               VALUES ($1, $2, $3)
               ON CONFLICT (email_hash) DO NOTHING`,
              [emailHash, safeBounceReason || "HARD_BOUNCE", input.eventId]
            );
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
