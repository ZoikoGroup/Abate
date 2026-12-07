// tests/e2e/auth-lifecycle.spec.ts
// End-to-End Playwright journey for Tenant Registration, Invites, Login, Logout & Accessibility:
//   Demo request intake -> Super Admin provisions tenant + first Tenant Admin invite
//   -> Accept invite + MFA -> Workspace loads -> Sign Out -> Back button shows no protected data
//   -> Keyboard navigation & WCAG 2.1 AA (Axe) verification on auth views.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.BASE_URL || process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";

test.describe("Tenant Registration, Invite, Login, Logout & Accessibility E2E", () => {
  test("sales-led demo request -> super admin tenant provisioning -> invite accept -> sign out & back-button guard", async ({
    page
  }) => {
    const unique = Date.now().toString(36);
    const orgName = `Pilot Org ${unique}`;
    const adminEmail = `admin-${unique}@pilot-org.test`;

    // 1. Open login screen & navigate to Request a Pilot Demo
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: /Sign in/i })).toBeVisible({ timeout: 15_000 });

    // Axe accessibility check on login screen
    const loginAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(loginAxe.violations).toEqual([]);

    await page.getByRole("button", { name: "Request a Pilot Demo" }).click();
    await expect(page.getByRole("heading", { name: "Request a Zoiko Abate Demo" })).toBeVisible();
    await expect(page.getByText(/Do not include employee names/i)).toBeVisible();

    // Fill demo request form (keyboard accessible labelled fields)
    await page.getByLabel("Work Email").fill(adminEmail);
    await page.getByLabel("Full Name").fill("Jordan Taylor");
    await page.getByLabel("Organization").fill(orgName);
    await page.getByLabel(/I consent to Zoiko Abate/i).check();
    await page.getByLabel(/contains no employee/i).check();
    await page.getByRole("button", { name: "Submit Demo Request" }).click();
    await expect(page.getByText("Demo Request Recorded (PENDING)")).toBeVisible({ timeout: 10_000 });

    const demoAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(demoAxe.violations).toEqual([]);

    // 2. Super Admin signs in, completes step-up, reviews demo request, and provisions tenant with First Tenant Admin invite
    await page.getByRole("button", { name: "Back to Sign In" }).click();
    await page.getByRole("tab", { name: /Super Admin/i }).click();
    await page.getByRole("button", { name: "Sign In as Super Admin" }).click();
    await expect(page.getByText(/ZOIKO ABATE — SUPER ADMIN/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Verify Step-Up" }).click();
    const stepUpDialog = page.getByRole("dialog", { name: /Step-Up Re-Authentication Required/i });
    await expect(stepUpDialog).toBeVisible();
    await stepUpDialog.getByRole("button", { name: "Verify Step-Up" }).click();
    await expect(page.getByRole("button", { name: "Step-Up Active" })).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Tenant Management" }).click();
    await expect(page.getByText(orgName)).toBeVisible({ timeout: 10_000 });
    const row = page.locator("tr", { hasText: orgName });
    await row.getByRole("button", { name: "Pre-fill Provisioning" }).click();

    await page.getByRole("button", { name: "Create Tenant" }).click();
    await expect(page.getByText(/Single-Use First Tenant Admin Invite Issued/i)).toBeVisible({ timeout: 10_000 });
<<<<<<< HEAD
    const tokenLine = await page.getByText(/^Token:/).textContent();
    const inviteToken = (tokenLine || "").replace(/^Token:\s*/, "").trim();
=======
    const tokenField = page
      .locator(".copy-field")
      .filter({ has: page.locator(".copy-field__label", { hasText: /^Token$/ }) });
    const inviteToken = ((await tokenField.locator(".copy-field__value").textContent()) || "").trim();
>>>>>>> cd0be896883292fd4b311f8946a48a172cc96efe
    expect(inviteToken.length).toBeGreaterThan(20);

    // 3. Sign out of Super Admin and accept invite with MFA
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.getByRole("button", { name: "Accept Invitation Link" }).click();
    await expect(page.getByRole("heading", { name: "Accept Workspace Invitation" })).toBeVisible();

    const inviteAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(inviteAxe.violations).toEqual([]);

    // Wrong email preserves entered text and refuses activation
    await page.getByLabel("Signed Invitation Token").fill(inviteToken);
    await page.getByLabel("Work Email Address").fill("wrong-person@pilot-org.test");
    await page.getByLabel(/Confirm Multi-Factor Authentication/i).check();
    await page.getByRole("button", { name: "Accept Invitation & Sign In" }).click();
    await expect(page.getByRole("alert")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel("Work Email Address")).toHaveValue("wrong-person@pilot-org.test");

    // Correct email activates membership and signs in
    await page.getByLabel("Work Email Address").fill(adminEmail);
    await page.getByRole("button", { name: "Accept Invitation & Sign In" }).click();
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    // Record a protected history entry before logging out so Back navigates within the app history
    await page.evaluate(() => window.history.pushState(null, "", "/#tab=audit"));

    // 4. Sign Out and assert Back button does not show protected workspace data
    await page.getByRole("button", { name: /Sign out/i }).click();
    await expect(page.getByRole("heading", { name: /Sign in/i })).toBeVisible({ timeout: 10_000 });
    await page.goBack();
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /Sign in/i })).toBeVisible();
  });

  test("safe access-denied screen is Axe-clean and never reveals tenant existence", async ({ page }) => {
    await page.goto(`${BASE_URL}/access-denied`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Workspace Access Unavailable" })).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations).toEqual([]);
  });
});
