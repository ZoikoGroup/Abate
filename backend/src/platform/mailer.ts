// backend/src/platform/mailer.ts
// Transactional email provider interface + Console & SMTP implementations.
// Security & Privacy Rules:
// - Never log verification tokens, invitation tokens, tokenized links, or raw email addresses.
// - Never include tracking pixels (<img>) or external beacons in email templates.
// - Never include protected workforce data in transactional emails.
// - In staging/production, configure SMTP over TLS with SPF/DKIM/DMARC alignment.

import nodemailer from "nodemailer";

export type MailStatus = "sent" | "failed" | "disabled" | "logged";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  kind: "access-verification" | "invite" | "demo-ack";
}

export interface EmailProvider {
  readonly name: "console" | "smtp";
  send(msg: EmailMessage): Promise<{ status: MailStatus; error?: string }>;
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

  async send(msg: EmailMessage): Promise<{ status: MailStatus; error?: string }> {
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

      await transporter.sendMail({
        from,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        headers: {
          "X-Auto-Response-Suppress": "All"
        }
      });

      console.log(
        JSON.stringify({
          event: "mailer.smtp",
          status: "sent",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to)
        })
      );
      return { status: "sent" };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error(
        JSON.stringify({
          event: "mailer.smtp",
          status: "failed",
          kind: msg.kind,
          recipientDomain: safeRecipientDomain(msg.to),
          error
        })
      );
      return { status: "failed", error };
    }
  }
}

export function isMailerEnabled(): boolean {
  return Boolean((process.env.SMTP_HOST || "").trim() && (process.env.SMTP_USER || "").trim() && (process.env.SMTP_PASS || "").trim());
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
  if (isMailerEnabled()) {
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

async function dispatchEmail(msg: EmailMessage): Promise<{ status: MailStatus; error?: string }> {
  if (isSuppressedRecipient(msg.to)) {
    return { status: "disabled" };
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
}): Promise<{ status: MailStatus; error?: string }> {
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
}): Promise<{ status: MailStatus; error?: string }> {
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
}): Promise<{ status: MailStatus; error?: string }> {
  const content = buildDemoRequestAckContent(opts);
  return dispatchEmail({ to: opts.to, kind: "demo-ack", ...content });
}
