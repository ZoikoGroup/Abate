// tests/e2e/auth-recovery-and-inquiries.spec.ts
// End-to-End Playwright + Axe WCAG 2.1 AA verification of:
// 1. Enterprise Login Screen split-panel navigation to Account Recovery (/forgot-password) & Email Verification (/auth/verify)
// 2. Live non-enumerating Email Verification Resend + invalid token safe error handling
// 3. Live Public Governance/Security Inquiry submission -> backend persistence -> Super Admin review with audit reason

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("Enterprise Auth Recovery, Email Verification & Public Inquiry Workflow (WCAG 2.1 AA)", () => {
  test("login links to Account Recovery and Standalone Email Verification with live resend & Axe clean", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Sign in to Zoiko Abate/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/PostgreSQL Forced RLS Isolation/i)).toBeVisible();

    const loginAxe = await new AxeBuilder({ page }).analyze();
    expect(loginAxe.violations).toEqual([]);

    // Navigate to Account Recovery (/forgot-password)
    await page.getByRole("button", { name: /Forgot password or MFA recovery\?/i }).click();
    await expect(page.getByRole("heading", { name: /Account Recovery & Sign-In Help/i })).toBeVisible();
    await expect(page.getByText(/Zero Local Passwords/i)).toBeVisible();

    const recoveryAxe = await new AxeBuilder({ page }).analyze();
    expect(recoveryAxe.violations).toEqual([]);

    // Navigate to Standalone Email Verification (/auth/verify)
    await page.getByRole("button", { name: /Verify or Resend Email Code/i }).click();
    await expect(page.getByRole("heading", { name: /Verify Your Work Email/i })).toBeVisible();

    const verifyAxe = await new AxeBuilder({ page }).analyze();
    expect(verifyAxe.violations).toEqual([]);

    // Test invalid token safe error
    await page.locator("#standalone-verify-code").fill("invalid_verification_code_for_e2e_test_123456");
    await page.getByRole("button", { name: /Confirm Email Address/i }).click();
    await expect(page.getByRole("alert")).toContainText(/invalid, expired, or has already been used/i);

    // Test non-enumerating resend verification code (202 Accepted)
    await page.locator("#resend-work-email").fill("governance-lead@enterprise-firm.example");
    await page.getByRole("button", { name: /Resend Verification Code/i }).click();
    await expect(page.getByRole("status").filter({ hasText: /If a pending pilot access request exists/i })).toBeVisible();
  });

  test("public security review inquiry persists to backend and can be reviewed in Super Admin Console", async ({ page }) => {
    const suffix = Date.now().toString().slice(-6);
    const orgName = `E2E Security Review LLP ${suffix}`;
    const rawEmail = `sec-counsel-${suffix}@firm.example`;

    await page.goto("/security/review-request");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });

    await page.locator("#pub-email").fill(rawEmail);
    await page.locator("#pub-org").fill(orgName);
    await page.locator("#pub-notes").fill("Requesting architecture and PostgreSQL RLS security review pack for pilot procurement.");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: /^Submit$/i }).click();

    // Redirects to confirmation only after live backend 202 acceptance
    await expect(page).toHaveURL(/\/confirmation/);

    // Sign in as Super Admin and verify persisted inquiry appears with masked email and can be marked REVIEWED
    await page.goto("/login");
    await page.getByRole("tab", { name: /Super Admin \/ Platform Console/i }).click();
    await page.getByRole("button", { name: /Sign In as Super Admin/i }).click();
    await expect(page.getByText(/ZOIKO ABATE — SUPER ADMIN/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /Access Requests/i }).click();
    await expect(page.getByRole("heading", { name: /Public Governance, Security & Consultation Inquiries/i })).toBeVisible();

    const inqRow = page.locator("tr", { hasText: orgName });
    await expect(inqRow).toBeVisible({ timeout: 10_000 });
    await expect(inqRow.getByText("SECURITY_REVIEW")).toBeVisible();
    await expect(inqRow.getByText("RECEIVED")).toBeVisible();
    // Raw email must be masked in Super Admin view
    await expect(page.getByText(rawEmail)).toHaveCount(0);

    await inqRow.getByRole("button", { name: /Mark Reviewed/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator("#confirm-reason-input").fill("Procurement security review packet assigned to Platform Ops");
    await dialog.getByRole("button", { name: /Mark Reviewed/i }).click();

    await expect(page.getByText(/Public inquiry \(SECURITY_REVIEW\) marked REVIEWED/i)).toBeVisible({ timeout: 10_000 });
    await expect(inqRow.getByText("REVIEWED")).toBeVisible();
  });
});
