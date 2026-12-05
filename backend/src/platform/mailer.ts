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

const BRAND = "#3B1F5C";

interface Rendered {
  subject: string;
  text: string;
  html: string;
}

function button(label: string, href: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td style="background:${BRAND};border-radius:6px">
<a href="${esc(href)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:600;text-decoration:none;font-size:15px">${esc(label)}</a></td></tr></table>`;
}

function note(inner: string): string {
  return `<p style="font-size:13px;line-height:1.5;color:#555">${inner}</p>`;
}

function layout(heading: string, bodyHtml: string, preheader: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f2f7">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f2f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#2F343A">
<tr><td style="background:${BRAND};padding:18px 28px;color:#ffffff;font-size:18px;font-weight:700;letter-spacing:1px">ZOIKO ABATE</td></tr>
<tr><td style="padding:28px">
<h2 style="margin:0 0 16px;font-size:20px;color:${BRAND}">${esc(heading)}</h2>
<div style="font-size:15px;line-height:1.6">${bodyHtml}</div>
</td></tr>
<tr><td style="padding:16px 28px;background:#faf9fc;border-top:1px solid #eee;font-size:12px;color:#777">
Zoiko Abate &middot; Change the work. Not the worker.<br/>If you were not expecting this email, you can safely ignore it.</td></tr>
</table></td></tr></table></body></html>`;
}

export function inviteLink(inviteToken: string): string {
  const base = loadConfig().clientUrl.replace(/\/+$/, "");
  return `${base}/accept-invite?invite=${encodeURIComponent(inviteToken)}`;
}

// ---------------------------------------------------------------------------------------------
// Templates (pure: they return subject/text/html and never send). Add new mail types here.
// ---------------------------------------------------------------------------------------------

export function renderInviteEmail(args: {
  inviteToken: string;
  expiresAt: string;
  kind: "first-admin" | "member";
  tenantName?: string;
  roleLabel?: string;
}): Rendered {
  const link = inviteLink(args.inviteToken);
  const expires = new Date(args.expiresAt).toUTCString();
  const isAdmin = args.kind === "first-admin";
  const what = isAdmin
    ? `You have been invited to set up${args.tenantName ? ` the ${args.tenantName}` : " a"} workspace on Zoiko Abate as its first Tenant Admin.`
    : `You have been invited to join${args.tenantName ? ` ${args.tenantName}` : " a workspace"} on Zoiko Abate${args.roleLabel ? ` as ${args.roleLabel}` : ""}.`;
  const subject = isAdmin ? "Set up your Zoiko Abate workspace" : "You're invited to Zoiko Abate";
  const text = `${what}

Accept your invitation: ${link}

The link is single-use, tied to this email address, expires ${expires}, and requires multi-factor authentication.`;
  const html = layout(
    isAdmin ? "Set up your workspace" : "You're invited",
    `<p>${esc(what)}</p>${button("Accept invitation", link)}
${note(`Or paste this link into your browser:<br/><span style="word-break:break-all">${esc(link)}</span>`)}
${note(`The link is single-use, tied to this email address, expires ${esc(expires)}, and requires multi-factor authentication.`)}`,
    what
  );
  return { subject, text, html };
}

export function renderDemoRequestReceived(args: { fullName: string; organizationName: string }): Rendered {
  const text = `Hello ${args.fullName},

Thanks for your interest in Zoiko Abate. We received the demo request for ${args.organizationName}. Our onboarding team will review your sector pack, region and jurisdiction and get back to you before provisioning a workspace.`;
  const html = layout(
    "We received your demo request",
    `<p>Hello ${esc(args.fullName)},</p>
<p>Thanks for your interest in Zoiko Abate. We received the demo request for <strong>${esc(args.organizationName)}</strong>.</p>
<p>Our onboarding team will review your sector pack, region and jurisdiction and get back to you before provisioning a workspace.</p>`,
    "Our onboarding team will be in touch."
  );
  return { subject: "We received your Zoiko Abate demo request", text, html };
}

export function renderDemoRequestUpdate(args: {
  fullName: string;
  organizationName: string;
  status: "PROVISIONED" | "DECLINED" | "REVIEWED";
}): Rendered {
  const line =
    args.status === "PROVISIONED"
      ? `Good news: a workspace for ${args.organizationName} has been provisioned. You will receive a separate invitation email to activate it.`
      : args.status === "DECLINED"
        ? `After review, we are unable to proceed with the demo request for ${args.organizationName} at this time. Reply to this email if you would like to discuss it.`
        : `We have reviewed the demo request for ${args.organizationName}. Our onboarding team will contact you with next steps.`;
  const subject =
    args.status === "PROVISIONED" ? "Your Zoiko Abate workspace is ready to activate"
      : args.status === "DECLINED" ? "Update on your Zoiko Abate demo request"
        : "Your Zoiko Abate demo request has been reviewed";
  const text = `Hello ${args.fullName},\n\n${line}`;
  const html = layout(
    args.status === "PROVISIONED" ? "Your workspace is provisioned" : "Update on your demo request",
    `<p>Hello ${esc(args.fullName)},</p><p>${esc(line)}</p>`,
    line
  );
  return { subject, text, html };
}

export function renderWelcome(args: { tenantName?: string; roleLabel: string }): Rendered {
  const base = loadConfig().clientUrl.replace(/\/+$/, "");
  const where = args.tenantName ? ` to ${args.tenantName}` : "";
  const text = `Welcome${where} on Zoiko Abate. Your invitation was accepted and you now have the ${args.roleLabel} role.

Open the workspace: ${base}/login`;
  const html = layout(
    "Welcome to Zoiko Abate",
    `<p>Your invitation was accepted${args.tenantName ? ` and you have joined <strong>${esc(args.tenantName)}</strong>` : ""}. Your role is <strong>${esc(args.roleLabel)}</strong>.</p>
${button("Open workspace", `${base}/login`)}
${note("If you did not accept this invitation, contact your administrator immediately.")}`,
    "Your invitation was accepted."
  );
  return { subject: "Welcome to Zoiko Abate", text, html };
}

// ---------------------------------------------------------------------------------------------
// Senders
// ---------------------------------------------------------------------------------------------

const toMail = (to: string, r: Rendered): Mail => ({ to, subject: r.subject, text: r.text, html: r.html });

export const sendInviteEmail = (args: Parameters<typeof renderInviteEmail>[0] & { to: string }): Promise<MailStatus> =>
  deliver(toMail(args.to, renderInviteEmail(args)));

export const sendDemoRequestAck = (args: { to: string; fullName: string; organizationName: string }): Promise<MailStatus> =>
  deliver(toMail(args.to, renderDemoRequestReceived(args)));

export const sendDemoRequestUpdate = (args: Parameters<typeof renderDemoRequestUpdate>[0] & { to: string }): Promise<MailStatus> =>
  deliver(toMail(args.to, renderDemoRequestUpdate(args)));

export const sendWelcomeEmail = (args: Parameters<typeof renderWelcome>[0] & { to: string }): Promise<MailStatus> =>
  deliver(toMail(args.to, renderWelcome(args)));

/** Sends a one-off rendered message, bypassing the fixture-domain suppression. For manual template previews only. */
export async function sendPreview(to: string, r: Rendered): Promise<MailStatus> {
  if (!isMailerEnabled()) return "disabled";
  const cfg = loadConfig();
  try {
    await getTransport().sendMail({ from: `"Zoiko Abate" <${cfg.smtpFrom}>`, to, subject: `[Sample] ${r.subject}`, text: r.text, html: r.html });
    return "sent";
  } catch (err) {
    console.error(`[mailer] preview failed (${err instanceof Error ? (err as NodeJS.ErrnoException).code || err.name : "UNKNOWN"})`);
    return "failed";
  }
}
