// backend/src/platform/mailer.ts
// Transactional email provider interface + Console & SMTP implementations.
// Security & Privacy Rules:
// - Never log verification tokens, invitation tokens, tokenized links, or raw email addresses.
// - Never include tracking pixels (<img>) or external beacons in email templates.
// - Never include protected workforce data in transactional emails.
// - In staging/production, configure SMTP over TLS with SPF/DKIM/DMARC alignment.

import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { safePinnedHttpRequest } from "./ssrf";

export type MailStatus = "sent" | "failed" | "disabled" | "logged" | "suppressed";

export interface EmailSendResult {
  status: MailStatus;
  providerMessageId?: string;
  error?: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  kind: "access-verification" | "invite" | "demo-ack";
}

export interface EmailProvider {
  readonly name: "console" | "smtp" | "http";
  send(msg: EmailMessage): Promise<EmailSendResult>;
}

/** Strips any email addresses or long tokens from provider error messages before logging. */
export function sanitizeMailerError(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : String(raw || "unknown_error");
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted-token]")
    .slice(0, 240);
}

const memEmailSuppressions = new Map<string, { reason: string; providerEventId: string | null; createdAt: string }>();

export function resetMemoryEmailSuppressions(): void {
  memEmailSuppressions.clear();
}

export function isMemoryEmailSuppressed(emailHash: string): boolean {
  return memEmailSuppressions.has(emailHash);
}

export function recordMemoryEmailSuppression(emailHash: string, reason: string, providerEventId?: string | null): void {
  memEmailSuppressions.set(emailHash, {
    reason: reason.slice(0, 120),
    providerEventId: providerEventId ?? null,
    createdAt: new Date().toISOString()
  });
}

export function signEmailWebhookPayload(rawPayload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawPayload, "utf8").digest("hex");
}

export function verifyEmailWebhookSignature(rawPayload: string, providedSig: string | null | undefined, secret: string): boolean {
  if (!providedSig || !secret) return false;
  const clean = providedSig.trim().replace(/^sha256=/i, "");
  const expected = signEmailWebhookPayload(rawPayload, secret);
  if (clean.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(clean, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

const SUPPRESSED_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "invalid",
  "localhost",
  "test"
]);

export function isSuppressedRecipient(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return true;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return SUPPRESSED_DOMAINS.has(domain) || domain.endsWith(".example") || domain.endsWith(".invalid");
}

function safeRecipientDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at > 0 ? email.slice(at + 1).trim().toLowerCase() : "unknown";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function inviteLink(_token?: string): string {
  // Never place invitation tokens in URL paths or query strings (avoids proxy log, history, and Referer leakage).
  const base = (process.env.APP_PUBLIC_URL || process.env.PUBLIC_APP_URL || "http://localhost:5173").replace(/\/+$/, "");
  return `${base}/accept-invite`;
}

export class ConsoleEmailProvider implements EmailProvider {
  public readonly name = "console" as const;
  private readonly sink: (line: string) => void;

  constructor(sink: (line: string) => void = (line) => console.log(line)) {
    this.sink = sink;
  }

  async send(msg: EmailMessage): Promise<{ status: MailStatus; error?: string }> {
    // Metadata-only log: never emits tokens, links, bodies, or full email addresses.
    this.sink(
      JSON.stringify({
        event: "mailer.console",
        kind: msg.kind,
        recipientDomain: safeRecipientDomain(msg.to),
        subject: msg.subject
      })
    );
    return { status: "logged" };
  }
}

export class SmtpEmailProvider implements EmailProvider {
  public readonly name = "smtp" as const;

  async send(msg: EmailMessage): Promise<EmailSendResult> {
    const host = (process.env.SMTP_HOST || "").trim();
    const port = Number(process.env.SMTP_PORT || "587");
    const user = (process.env.SMTP_USER || "").trim();
    const pass = (process.env.SMTP_PASS || "").trim();
    const from = (process.env.SMTP_FROM || user || "no-reply@abate.local").trim();

    if (!host || !user || !pass) {
      return { status: "disabled" };
    }

    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: { user, pass }
      });

      const info = await transporter.sendMail({
        from,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        headers: {
          "X-Auto-Response-Suppress": "All"
        }
      });

      const providerMessageId = typeof info?.messageId === "string" && info.messageId ? info.messageId : `smtp-${crypto.randomUUID()}`;
      console.log(
        JSON.stringify({
          event: "mailer.smtp",
          status: "sent",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to),
          providerMessageId
        })
      );
      return { status: "sent", providerMessageId };
    } catch (err) {
      const safeError = sanitizeMailerError(err);
      console.error(
        JSON.stringify({
          event: "mailer.smtp",
          status: "failed",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to),
          error: safeError
        })
      );
      return { status: "failed", error: safeError };
    }
  }
}

/**
 * Provider-agnostic HTTPS transactional email adapter (compatible with Resend/Postmark/SES gateway).
 * Enforces SSRF outbound guard, zero tracking headers, and sanitized error logs.
 */
export class HttpApiEmailProvider implements EmailProvider {
  public readonly name = "http" as const;

  async send(msg: EmailMessage): Promise<EmailSendResult> {
    const apiUrl = (process.env.EMAIL_API_URL || "").trim();
    const apiKey = (process.env.EMAIL_API_KEY || "").trim();
    const from = (process.env.SMTP_FROM || process.env.EMAIL_FROM || "no-reply@abate.local").trim();
    if (!apiUrl || !apiKey) {
      return { status: "disabled" };
    }
    try {
      const res = await safePinnedHttpRequest(apiUrl, {
        method: "POST",
        label: "Transactional email API endpoint",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          from,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
          trackOpens: false,
          trackLinks: false
        }),
        timeoutMs: 8000,
        maxResponseBytes: 64 * 1024
      });
      if (res.status < 200 || res.status >= 300) {
        const safeError = sanitizeMailerError(`HTTP_${res.status}`);
        return { status: "failed", error: safeError };
      }
      const data = (() => {
        try {
          return JSON.parse(res.text || "{}");
        } catch {
          return {};
        }
      })() as { id?: string; messageId?: string; MessageID?: string };
      const providerMessageId = data.id || data.messageId || data.MessageID || `http-${crypto.randomUUID()}`;
      console.log(
        JSON.stringify({
          event: "mailer.http",
          status: "sent",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to),
          providerMessageId
        })
      );
      return { status: "sent", providerMessageId };
    } catch (err) {
      const safeError = sanitizeMailerError(err);
      console.error(
        JSON.stringify({
          event: "mailer.http",
          status: "failed",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to),
          error: safeError
        })
      );
      return { status: "failed", error: safeError };
    }
  }
}

export function isHttpEmailApiEnabled(): boolean {
  return Boolean((process.env.EMAIL_API_URL || "").trim() && (process.env.EMAIL_API_KEY || "").trim());
}

export function isMailerEnabled(): boolean {
  return Boolean(
    ((process.env.SMTP_HOST || "").trim() && (process.env.SMTP_USER || "").trim() && (process.env.SMTP_PASS || "").trim()) ||
    isHttpEmailApiEnabled()
  );
}

export function resolveEmailProvider(): EmailProvider | null {
  const env = (process.env.APP_ENV || "local").trim().toLowerCase();
  const hardened = env === "staging" || env === "production";
  const requested = (process.env.ABATE_EMAIL_PROVIDER || "").trim().toLowerCase();

  if (requested === "disabled") {
    return null;
  }
  if (hardened && requested === "console") {
    throw new Error(`ConsoleEmailProvider is prohibited in APP_ENV=${env}`);
  }
  if (requested === "http" || (!requested && isHttpEmailApiEnabled())) {
    if (isHttpEmailApiEnabled()) return new HttpApiEmailProvider();
  }
  if ((process.env.SMTP_HOST || "").trim() && (process.env.SMTP_USER || "").trim() && (process.env.SMTP_PASS || "").trim()) {
    return new SmtpEmailProvider();
  }
  if (!hardened && (env === "local" || env === "test" || requested === "console")) {
    return new ConsoleEmailProvider();
  }
  return null;
}

export function buildAccessVerificationEmailContent(opts: {
  fullName: string;
  organisationName: string;
  verificationToken: string;
  expiresAt: string;
}): Pick<EmailMessage, "subject" | "text" | "html"> {
  const base = (process.env.APP_PUBLIC_URL || process.env.PUBLIC_APP_URL || "http://localhost:5173").replace(/\/+$/, "");
  const safeName = escapeHtml(opts.fullName);
  const safeOrg = escapeHtml(opts.organisationName);
  const safeToken = escapeHtml(opts.verificationToken);
  const safeExpiry = escapeHtml(opts.expiresAt);
  const subject = "Verify your Zoiko Abate pilot access request";
  const text = [
    `Hello ${opts.fullName},`,
    "",
    `Please verify your email address for the Zoiko Abate pilot access request for ${opts.organisationName}.`,
    `Open ${base}/verify-email and enter your single-use verification code:`,
    "",
    opts.verificationToken,
    "",
    `This code expires at ${opts.expiresAt} and can only be used once.`
  ].join("\n");
  const html = [
    `<p>Hello ${safeName},</p>`,
    `<p>Please verify your email address for the Zoiko Abate pilot access request for <strong>${safeOrg}</strong>.</p>`,
    `<p>Open <a href="${escapeHtml(base)}/verify-email">${escapeHtml(base)}/verify-email</a> and enter your single-use verification code:</p>`,
    `<p><code>${safeToken}</code></p>`,
    `<p>This code expires at ${safeExpiry} and can only be used once.</p>`
  ].join("");
  return { subject, text, html };
}

export function buildInviteEmailContent(opts: {
  inviteToken: string;
  expiresAt: string;
  kind: "first-admin" | "member";
  tenantName?: string;
  roleLabel?: string;
}): Pick<EmailMessage, "subject" | "text" | "html"> {
  const link = inviteLink();
  const roleDesc = opts.roleLabel || (opts.kind === "first-admin" ? "Tenant Administrator" : "Tenant Member");
  const orgDesc = opts.tenantName ? ` for ${opts.tenantName}` : "";
  const subject = `Your Zoiko Abate ${roleDesc} invitation${orgDesc}`;
  const text = [
    `You have been invited as ${roleDesc}${orgDesc} in Zoiko Abate.`,
    "",
    `Open ${link} and enter your single-use invitation code:`,
    "",
    opts.inviteToken,
    "",
    `This invitation expires at ${opts.expiresAt} and can only be used once.`
  ].join("\n");
  const html = [
    `<p>You have been invited as <strong>${escapeHtml(roleDesc)}</strong>${escapeHtml(orgDesc)} in Zoiko Abate.</p>`,
    `<p>Open <a href="${escapeHtml(link)}">${escapeHtml(link)}</a> and enter your single-use invitation code:</p>`,
    `<p><code>${escapeHtml(opts.inviteToken)}</code></p>`,
    `<p>This invitation expires at ${escapeHtml(opts.expiresAt)} and can only be used once.</p>`
  ].join("");
  return { subject, text, html };
}

export function buildDemoRequestAckContent(opts: {
  fullName?: string;
  contactName?: string;
  organizationName?: string;
  companyName?: string;
  requestId?: string;
}): Pick<EmailMessage, "subject" | "text" | "html"> {
  const name = opts.fullName || opts.contactName || "there";
  const org = opts.organizationName || opts.companyName || "your organization";
  const refSuffix = opts.requestId ? ` (reference ${opts.requestId})` : "";
  const refHtml = opts.requestId ? ` (reference <code>${escapeHtml(opts.requestId)}</code>)` : "";
  const subject = "Zoiko Abate pilot request received";
  const text = [
    `Hello ${name},`,
    "",
    `We have received your Zoiko Abate pilot request for ${org}${refSuffix}.`
  ].join("\n");
  const html = [
    `<p>Hello ${escapeHtml(name)},</p>`,
    `<p>We have received your Zoiko Abate pilot request for <strong>${escapeHtml(org)}</strong>${refHtml}.</p>`
  ].join("");
  return { subject, text, html };
}

async function dispatchEmail(msg: EmailMessage): Promise<EmailSendResult> {
  if (isSuppressedRecipient(msg.to)) {
    return { status: "suppressed" };
  }
  const provider = resolveEmailProvider();
  if (!provider) {
    return { status: "disabled" };
  }
  return provider.send(msg);
}

export async function sendAccessVerificationEmail(opts: {
  to: string;
  fullName: string;
  organisationName: string;
  verificationToken: string;
  expiresAt: string;
}): Promise<EmailSendResult> {
  const content = buildAccessVerificationEmailContent(opts);
  return dispatchEmail({ to: opts.to, kind: "access-verification", ...content });
}

export async function sendInviteEmail(opts: {
  to: string;
  inviteToken: string;
  expiresAt: string;
  kind: "first-admin" | "member";
  tenantName?: string;
  roleLabel?: string;
}): Promise<EmailSendResult> {
  const content = buildInviteEmailContent(opts);
  return dispatchEmail({ to: opts.to, kind: "invite", ...content });
}

export async function sendDemoRequestAck(opts: {
  to: string;
  fullName?: string;
  contactName?: string;
  organizationName?: string;
  companyName?: string;
  requestId?: string;
}): Promise<EmailSendResult> {
  const content = buildDemoRequestAckContent(opts);
  return dispatchEmail({ to: opts.to, kind: "demo-ack", ...content });
}
