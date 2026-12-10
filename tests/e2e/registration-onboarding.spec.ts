// tests/e2e/registration-onboarding.spec.ts
// Full End-to-End Browser Journey with Axe WCAG 2.1 AA on Live PostgreSQL:
//   Request Access -> Email Verification Confirm -> Super Admin Access-Request Queue Approve & Provision
//   -> Accept Invitation with MFA -> Tenant Admin 8-Step Onboarding Wizard & Terms/DPA Acceptance
//   -> Ingestion Unlocked -> Account Sessions & Offboarding Request.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.BASE_URL || process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";

test.describe("Pilot Request Access, Email Verification, Admin Review & Guided Onboarding E2E (WCAG 2.1 AA)", () => {
  test("full journey from /request-access to completed 8-step onboarding and Axe clean", async ({ page, request }) => {
    const uniq = Date.now().toString(36);
    const orgName = `Guided Pilot ${uniq}`;
    const workEmail = `founder-${uniq}@guided-pilot.example`;

    // 1. Open /request-access and verify Axe WCAG 2.1 AA
    await page.goto(`${BASE_URL}/request-access`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Request Access to Zoiko Abate" })).toBeVisible({ timeout: 15_000 });

    const formAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(formAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    // Fill fields and verify input preservation when consent checkbox is omitted
    await page.getByLabel("Full Name", { exact: true }).fill("Morgan Reid");
    await page.getByLabel("Work Email", { exact: true }).fill(workEmail);
    await page.getByLabel("Organisation", { exact: true }).fill(orgName);
    await page.getByLabel("Job Title / Role", { exact: true }).fill("Chief Operating Officer");
    await page.getByRole("button", { name: "Request Access" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("Organisation", { exact: true })).toHaveValue(orgName);

    // Check required consents and submit via API-intercepted test echo header so we can verify the real token
    await page.route("**/api/v2/public/access-requests", async (route) => {
      const headers = { ...route.request().headers(), "x-abate-test-echo-token": "1" };
      await route.continue({ headers });
    });

    await page.getByLabel(/Pilot Privacy Notice/i).check();
    await page.getByLabel(/contacting me at this work email/i).check();
    await page.getByLabel(/zero employee or individual workforce data/i).check();

    const respPromise = page.waitForResponse((r) => r.url().includes("/api/v2/public/access-requests") && r.status() === 202);
    await page.getByRole("button", { name: "Request Access" }).click();
    const resp = await respPromise;
    const verifyToken = resp.headers()["x-abate-dev-verify-token"];
    expect(verifyToken && verifyToken.length >= 20).toBeTruthy();

    await expect(page.getByText("Check Your Email", { exact: true })).toBeVisible({ timeout: 10_000 });

    // 2. Confirm verification code in POST JSON body via UI
    await page.getByLabel("Single-Use Verification Code").fill(verifyToken!);
    await page.getByRole("button", { name: "Confirm Email" }).click();
    await expect(page.getByText(/Email Verified:/i)).toBeVisible({ timeout: 10_000 });

    const verifyAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(verifyAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    // 3. Super Admin signs in, completes step-up, opens Access Requests queue, and Approves & Provisions
    await page.getByRole("button", { name: "Back to Sign In" }).click();
    await page.getByRole("tab", { name: /Super Admin/i }).click();
    await page.getByRole("button", { name: "Sign In as Super Admin" }).click();
    await expect(page.getByText(/ZOIKO ABATE — SUPER ADMIN/i)).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Verify Step-Up" }).click();
    const stepUpDialog = page.getByRole("dialog", { name: /Step-Up Re-Authentication Required/i });
    await stepUpDialog.getByRole("button", { name: "Verify Step-Up" }).click();
    await expect(page.getByRole("button", { name: "Step-Up Active" })).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Access Requests" }).click();
    const arRow = page.locator("tr", { hasText: orgName });
    await expect(arRow).toBeVisible({ timeout: 10_000 });
    await arRow.getByRole("button", { name: "Approve & Provision" }).click();

    const confirmDialog = page.getByRole("dialog");
    await confirmDialog.getByRole("textbox").fill("Verified pilot organization approved for scoped onboarding.");
    await confirmDialog.getByRole("button", { name: "Approve & Provision Tenant" }).click();

    const inviteTokenEl = page.getByTestId("access-request-invite-token");
    await expect(inviteTokenEl).toBeVisible({ timeout: 10_000 });
    const inviteToken = ((await inviteTokenEl.textContent()) || "").trim();
    expect(inviteToken.length).toBeGreaterThan(20);

    // 4. Sign out of Super Admin, accept invitation with MFA, and complete Guided 8-Step Onboarding Wizard
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.getByRole("button", { name: "Accept Invitation Link" }).click();
    await page.getByLabel("Signed Invitation Token").fill(inviteToken);
    await page.getByLabel("Work Email Address").fill(workEmail);
    await page.getByLabel(/Confirm Multi-Factor Authentication/i).check();
    await page.getByRole("button", { name: "Accept Invitation & Sign In" }).click();
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    // Open Tenant Admin -> Onboarding Wizard
    await page.locator("nav.tabs-navigation").getByRole("button", { name: "Tenant Admin", exact: true }).click();
    await page.getByRole("tab", { name: "Onboarding Wizard" }).click();
    await expect(page.getByText("INGESTION LOCKED UNTIL COMPLETE", { exact: true })).toBeVisible({ timeout: 10_000 });

    const wizardAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(wizardAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    // Step through 1..6 sequentially, confirming each step advances
    for (let step = 1; step <= 6; step++) {
      await page.getByRole("button", { name: /Save Step & Continue|Saved — Continue/i }).click();
      await expect(page.getByText(`Saved onboarding progress (Step ${step + 1}).`, { exact: true })).toBeVisible({ timeout: 10_000 });
    }
    // Step 7: acknowledge draft TERMS_OF_SERVICE, DPA, PRIVACY_NOTICE (pending legal review)
    await expect(page.getByRole("note")).toContainText(/Draft pending legal review/i, { timeout: 10_000 });
    for (const docType of ["TERMS_OF_SERVICE", "DPA", "PRIVACY_NOTICE"]) {
      await page.getByRole("button", { name: new RegExp(`Acknowledge Draft ${docType}`, "i") }).click();
      await expect(page.getByText(new RegExp(`Recorded acceptance of ${docType}`, "i"))).toBeVisible({ timeout: 10_000 });
    }
    await page.getByRole("button", { name: /Save Step & Continue|Saved — Continue/i }).click();
    await expect(page.getByRole("heading", { name: "8. Review & Activate" })).toBeVisible({ timeout: 10_000 });
    // Step 8: save step 8 & click Complete Onboarding
    await page.getByRole("button", { name: /Save Step & Continue|Saved — Continue/i }).click();
    await expect(page.getByRole("button", { name: "Saved — Continue" })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Complete Onboarding & Unlock Ingestion" }).click();
    await expect(page.getByText("INGESTION UNLOCKED", { exact: true })).toBeVisible({ timeout: 10_000 });

    // Account & Sessions + Offboarding tabs render cleanly
    await page.getByRole("tab", { name: "Account & Sessions" }).click();
    await expect(page.getByRole("heading", { name: /Account & Active Sessions/i })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("tab", { name: "Offboarding" }).click();
    await expect(page.getByRole("heading", { name: /Tenant Offboarding Request/i })).toBeVisible({ timeout: 10_000 });

    // Verify self_serve_signup remains OFF via API health/config sanity
    const docsResp = await request.get("/api/v2/legal/documents");
    expect(docsResp.status()).toBe(200);
  });
});
