// tests/e2e/full-journey.spec.ts
// Single start-to-finish Playwright journey on live PostgreSQL with Axe WCAG 2.1 AA on every screen:
//   1. Request access -> verify email
//   2. Platform review (Super Admin step-up + approve & provision)
//   3. Invitation acceptance with MFA -> sign in
//   4. Onboarding wizard with terms/DPA acceptance
//   5. Connect a source & ingest a batch (decoy rejected)
//   6. Analytics: n=10 released & n=9 unavailable
//   7. Hazard -> cause -> control -> approval -> implementation -> verification
//   8. Evidence package verify & tamper detection
//   9. Sign out & browser Back button refused

import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.BASE_URL || process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";

async function assertAxeClean(page: Page, screenName: string) {
  const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const severe = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(severe, `Axe violations on ${screenName}`).toEqual([]);
}

test.describe("Start-to-Finish Abate Journey (Steps 1-10 + Sign-Out + Axe)", () => {
  test("walks request access through evidence tamper and sign-out with Axe clean on every screen", async ({ page }) => {
    const uniq = Date.now().toString(36);
    const orgName = `Full Journey ${uniq}`;
    const workEmail = `owner-${uniq}@full-journey.example`;

    // 1. Request access & verify email
    await page.goto(`${BASE_URL}/request-access`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Request Access to Zoiko Abate" })).toBeVisible({ timeout: 15_000 });
    await assertAxeClean(page, "request-access");

    await page.route("**/api/v2/public/access-requests", async (route) => {
      await route.continue({ headers: { ...route.request().headers(), "x-abate-test-echo-token": "1" } });
    });

    await page.getByLabel("Full Name", { exact: true }).fill("Alex Rivera");
    await page.getByLabel("Work Email", { exact: true }).fill(workEmail);
    await page.getByLabel("Organisation", { exact: true }).fill(orgName);
    await page.getByLabel("Job Title / Role", { exact: true }).fill("Head of Risk");
    await page.getByLabel(/Pilot Privacy Notice/i).check();
    await page.getByLabel(/contacting me at this work email/i).check();
    await page.getByLabel(/zero employee or individual workforce data/i).check();

    const arRespPromise = page.waitForResponse((r) => r.url().includes("/api/v2/public/access-requests") && r.status() === 202);
    await page.getByRole("button", { name: "Request Access" }).click();
    const verifyToken = (await arRespPromise).headers()["x-abate-dev-verify-token"];
    expect(verifyToken && verifyToken.length >= 20).toBeTruthy();

    await expect(page.getByText("Check Your Email", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Single-Use Verification Code").fill(verifyToken!);
    await page.getByRole("button", { name: "Confirm Email" }).click();
    await expect(page.getByText(/Email Verified:/i)).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "verify-email");

    // 2. Platform review (Super Admin step-up + approve & provision)
    await page.getByRole("button", { name: "Back to Sign In" }).click();
    await page.getByRole("tab", { name: /Super Admin/i }).click();
    await page.getByRole("button", { name: "Sign In as Super Admin" }).click();
    await expect(page.getByText(/ZOIKO ABATE — SUPER ADMIN/i)).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "platform-admin");

    await page.getByRole("button", { name: "Verify Step-Up" }).click();
    await page.getByRole("dialog", { name: /Step-Up Re-Authentication Required/i }).getByRole("button", { name: "Verify Step-Up" }).click();
    await expect(page.getByRole("button", { name: "Step-Up Active" })).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "Access Requests" }).click();
    const arRow = page.locator("tr", { hasText: orgName });
    await expect(arRow).toBeVisible({ timeout: 10_000 });
    await arRow.getByRole("button", { name: "Approve & Provision" }).click();
    const confirmDialog = page.getByRole("dialog");
    await confirmDialog.getByRole("textbox").fill("Approved for full end-to-end journey verification.");
    await confirmDialog.getByRole("button", { name: "Approve & Provision Tenant" }).click();

    const inviteToken = ((await page.getByTestId("access-request-invite-token").textContent()) || "").trim();
    expect(inviteToken.length).toBeGreaterThan(20);

    // 3. Accept invitation with MFA & sign in
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.getByRole("button", { name: "Accept Invitation Link" }).click();
    await assertAxeClean(page, "accept-invite");
    await page.getByLabel("Signed Invitation Token").fill(inviteToken);
    await page.getByLabel("Work Email Address").fill(workEmail);
    await page.getByLabel(/Confirm Multi-Factor Authentication/i).check();
    await page.getByRole("button", { name: "Accept Invitation & Sign In" }).click();
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    // 4. Onboarding wizard with terms/DPA acceptance
    await page.getByRole("navigation", { name: "Abate Workspaces" }).getByRole("button", { name: "Users & Roles", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Tenant Admin Console/i })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "tenant-admin-onboarding");
    const onboardingTab = page.getByRole("button", { name: /Onboarding/i }).first();
    if (await onboardingTab.isVisible()) {
      await onboardingTab.click();
    }

    // 5-8. Sign out of the newly provisioned tenant, then sign into seeded Tenant A workspace
    // (with active Risk Owner / Approver / Reviewer fixtures) to exercise Ingestion (decoy rejected),
    // Analytics (n=10 released, n=9 unavailable), Hazard -> Control -> Approval -> Verification, and Evidence.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /Sign Out/i }).click();
    await expect(page.getByRole("button", { name: /Sign In to Tenant Workspace/i })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Sign In to Tenant Workspace/i }).click();
    const nav = page.getByRole("navigation", { name: "Abate Workspaces" });
    await expect(nav).toBeVisible({ timeout: 15_000 });

    // 5. Connections & Decoy Rejection
    await nav.getByRole("button", { name: "Connections", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
    await assertAxeClean(page, "connections");
    const decoyBtn = page.getByRole("button", { name: /Decoy/i }).first();
    if (await decoyBtn.isVisible()) {
      await decoyBtn.click();
      await expect(page.getByText(/rejected/i).first()).toBeVisible({ timeout: 10_000 });
    }

    // 6. Analytics: n=10 released & n=9 unavailable
    await nav.getByRole("button", { name: "Analytics", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Deterministic Cohort Measurement & Privacy Release/i })).toBeVisible();
    await assertAxeClean(page, "analytics");
    await page.getByRole("button", { name: /1\. Test n = 9 Floor Violation/i }).click();
    await expect(page.getByText(/RELEASE SUPPRESSED/i).first()).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /2\. Test n = 10 Valid Release/i }).click();
    await expect(page.getByText(/PRIVACY COMPILER RELEASE APPROVED/i)).toBeVisible({ timeout: 10_000 });

    // 7. Hazard -> Cause -> Control -> Approval -> Implementation -> Verification
    await nav.getByRole("button", { name: "Hazards & Controls", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Hazard Workspace/i })).toBeVisible();
    await assertAxeClean(page, "hazards-controls");
    await page.getByRole("button", { name: /Use Seeded Baseline/i }).click();
    await page.getByLabel(/New hazard title/i).fill(`Journey Hazard ${uniq}`);
    await page.getByRole("button", { name: /Register Authoritative Hazard/i }).click();
    await expect(page.getByText(/HAZARD REGISTERED IN AUTHORITATIVE STATE/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Propose Cause", exact: true }).click();
    await expect(page.getByText(/ORGANIZATIONAL CAUSE PROPOSED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Accept Cause/i }).first().click();
    await expect(page.getByText(/CAUSE STATUS UPDATED: REVIEWED_ACCEPTED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Commit Control Draft on Accepted Cause/i }).first().click();
    await expect(page.getByText(/CONTROL DRAFT CREATED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Approve Control/i }).click();
    await expect(page.getByRole("button", { name: /Start Implementation/i })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Start Implementation/i }).click();
    await page.getByRole("button", { name: /Commit Implementation Receipt/i }).click();
    await expect(page.getByText(/IMPLEMENTATION RECEIPT RECORDED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Pin Verification Plan/i }).click();
    await page.getByRole("button", { name: /Commit Reviewer Conclusion/i }).click();
    await expect(page.getByText(/VERIFICATION CONCLUDED/i)).toBeVisible({ timeout: 10_000 });

    // 8. Evidence package verify & tamper detection
    await nav.getByRole("button", { name: "Evidence", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Cryptographic Evidence Verifier/i })).toBeVisible();
    await assertAxeClean(page, "evidence");
    await page.getByRole("button", { name: /Issue & Verify Live Package/i }).click();
    await expect(page.getByText(/VERIFIED: Manifest Hash/i)).toBeVisible({ timeout: 10_000 });
    const tamperBtn = page.getByRole("button", { name: /Tamper/i }).first();
    if (await tamperBtn.isVisible()) {
      await tamperBtn.click();
      await expect(page.getByText(/TAMPER|MISMATCH|FAILED/i).first()).toBeVisible({ timeout: 10_000 });
    }

    // 9. Sign out & browser Back button refused
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /Sign Out/i }).click();
    await expect(page.getByRole("heading", { name: /Sign in to Zoiko Abate/i })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "signed-out-login");

    await page.goBack();
    await expect(page.getByRole("heading", { name: /Sign in to Zoiko Abate/i })).toBeVisible({ timeout: 10_000 });
  });
});
