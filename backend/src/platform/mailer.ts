// backend/src/platform/mailer.ts
// Transactional email (invitations, demo-request acknowledgement) over SMTP.
// Best-effort by design: a mail failure never fails or rolls back the business command, and the
// invite token is never written to logs. Disabled when SMTP_HOST is unset, so local runs work without it.
import nodemailer, { type Transporter } from "nodemailer";
import { loadConfig } from "./config";

export type MailStatus = "sent" | "failed" | "disabled";

interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

let cached: { key: string; transport: Transporter } | null = null;

// Fixture / reserved domains used by the test suites and demos; never mail them.
const SUPPRESSED_DOMAINS = ["zoikoabate.dev", "example.com", "example.org", "example.net"];
const SUPPRESSED_SUFFIXES = [".test", ".invalid", ".internal", ".local", ".example"];

export function isSuppressedRecipient(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() || "";
  return !domain || SUPPRESSED_DOMAINS.includes(domain) || SUPPRESSED_SUFFIXES.some((s) => domain.endsWith(s));
}

export function isMailerEnabled(): boolean {
  const cfg = loadConfig();
  return Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass) && process.env.ABATE_DISABLE_EMAIL !== "1";
}

function getTransport(): Transporter {
  const cfg = loadConfig();
  const key = `${cfg.smtpHost}:${cfg.smtpPort}:${cfg.smtpSecure}:${cfg.smtpUser}`;
  if (!cached || cached.key !== key) {
    cached = {
      key,
      transport: nodemailer.createTransport({
        host: cfg.smtpHost,
        port: cfg.smtpPort,
        secure: cfg.smtpSecure,
        auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000
      })
    };
  }
  return cached.transport;
}

const esc = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function deliver(mail: Mail): Promise<MailStatus> {
  if (!isMailerEnabled() || isSuppressedRecipient(mail.to)) return "disabled";
  const cfg = loadConfig();
  try {
    await getTransport().sendMail({ from: `"Zoiko Abate" <${cfg.smtpFrom}>`, ...mail });
    return "sent";
  } catch (err) {
    // Log the failure class only: never the message body, link or credentials.
    const code = err instanceof Error ? (err as NodeJS.ErrnoException).code || err.name : "UNKNOWN";
    console.error(`[mailer] delivery failed (${code})`);
    return "failed";
  }
}

function layout(heading: string, bodyHtml: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#2F343A">
<h2 style="color:#3B1F5C">${esc(heading)}</h2>${bodyHtml}
<hr style="border:none;border-top:1px solid #ddd;margin:24px 0"/>
<p style="font-size:12px;color:#777">Zoiko Abate. Change the work, not the worker. If you were not expecting this email, you can ignore it.</p></div>`;
}

export function inviteLink(inviteToken: string): string {
  const base = loadConfig().clientUrl.replace(/\/+$/, "");
  return `${base}/accept-invite?invite=${encodeURIComponent(inviteToken)}`;
}

export async function sendInviteEmail(args: {
  to: string;
  inviteToken: string;
  expiresAt: string;
  kind: "first-admin" | "member";
  tenantName?: string;
  roleLabel?: string;
}): Promise<MailStatus> {
  const link = inviteLink(args.inviteToken);
  const expires = new Date(args.expiresAt).toUTCString();
  const what = args.kind === "first-admin"
    ? `You have been invited to set up${args.tenantName ? ` the ${args.tenantName}` : " a"} workspace on Zoiko Abate as its first Tenant Admin.`
    : `You have been invited to join${args.tenantName ? ` ${args.tenantName}` : " a workspace"} on Zoiko Abate${args.roleLabel ? ` as ${args.roleLabel}` : ""}.`;
  const text = `${what}

Accept your invitation: ${link}

The link is single-use, tied to this email address, expires ${expires}, and requires multi-factor authentication.`;
  const html = layout("You're invited to Zoiko Abate", `<p>${esc(what)}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#3B1F5C;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Accept invitation</a></p>
<p style="font-size:13px">Or paste this link into your browser:<br/><span style="word-break:break-all">${esc(link)}</span></p>
<p style="font-size:13px">The link is single-use, tied to this email address, expires ${esc(expires)}, and requires multi-factor authentication.</p>`);
  return deliver({ to: args.to, subject: "Your Zoiko Abate invitation", text, html });
}

export async function sendDemoRequestAck(args: { to: string; fullName: string; organizationName: string }): Promise<MailStatus> {
  const text = `Hello ${args.fullName},

Thanks for your interest in Zoiko Abate. We received the demo request for ${args.organizationName}. Our onboarding team will review your sector pack, region and jurisdiction and get back to you before provisioning a workspace.`;
  const html = layout("We received your demo request", `<p>Hello ${esc(args.fullName)},</p>
<p>Thanks for your interest in Zoiko Abate. We received the demo request for <strong>${esc(args.organizationName)}</strong>.</p>
<p>Our onboarding team will review your sector pack, region and jurisdiction and get back to you before provisioning a workspace.</p>`);
  return deliver({ to: args.to, subject: "We received your Zoiko Abate demo request", text, html });
}

export async function sendAccessVerificationEmail(args: {
  to: string;
  fullName: string;
  organisationName: string;
  verificationToken: string;
  expiresAt: string;
}): Promise<MailStatus> {
  const base = loadConfig().clientUrl.replace(/\/+$/, "");
  const verifyPage = `${base}/request-access`;
  const expires = new Date(args.expiresAt).toUTCString();
  // Plain template, zero tracking pixels, zero protected workforce data; token is entered into the verify form body.
  const text = `Hello ${args.fullName},

Please confirm your work email address to continue your pilot access request for ${args.organisationName} on Zoiko Abate.

Open ${verifyPage} and enter your single-use verification code:
${args.verificationToken}

This code is single-use and expires ${expires}. If you did not request access, you can ignore this email.`;
  const html = layout("Confirm your work email for Zoiko Abate", `<p>Hello ${esc(args.fullName)},</p>
<p>Please confirm your work email address to continue your pilot access request for <strong>${esc(args.organisationName)}</strong>.</p>
<p>Open <a href="${esc(verifyPage)}">${esc(verifyPage)}</a> and enter your single-use verification code:</p>
<p style="font-family:monospace;font-size:14px;background:#F5F2F8;padding:10px 12px;border-radius:4px;word-break:break-all">${esc(args.verificationToken)}</p>
<p style="font-size:13px">This code is single-use and expires ${esc(expires)}.</p>`);
  return deliver({ to: args.to, subject: "Confirm your work email — Zoiko Abate pilot access", text, html });
}
