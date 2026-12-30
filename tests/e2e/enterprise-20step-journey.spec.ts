// tests/e2e/enterprise-20step-journey.spec.ts
// End-to-End 20-Step Enterprise Demo Journey & AI-Disabled Fallback Verification (Parts 3, 6, 7):
// Exercises the redesigned enterprise shell (deep-plum sidebar, unified white header, breadcrumbs,
// search/jump-to-view, notifications, user profile menu, Lucide icons) across all 20 journey steps,
// plus full manual risk-assurance completion when AI is disabled.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";

test.describe("Enterprise 20-Step Demo Journey & AI-Disabled Workflow", () => {
  test("completes all 20 enterprise walkthrough steps on clearly labelled synthetic data and passes Axe", async ({
    page
  }) => {
    // Step 1: Open the login page
    await page.goto(`${BASE_URL}/login`);
    await expect(page.getByRole("heading", { name: /Sign in to Zoiko Abate/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".env-ribbon-demo")).toContainText("Synthetic demo data. Not customer data.");

    // Step 2: Authenticate
    await page.getByRole("button", { name: /Sign In to Tenant Workspace/i }).click();

    // Step 3: Enter the organization workspace & verify redesigned shell
    const nav = page.getByRole("navigation", { name: "Abate Workspaces" });
    await expect(nav).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("sidebar-org-context")).toBeVisible();
    await expect(page.getByTestId("sidebar-user-footer")).toBeVisible();
    await expect(page.getByTestId("workspace-strip")).toBeVisible();

    // Verify header notifications & user profile menu
    await page.getByRole("button", { name: /^Notifications/i }).click();
    await expect(page.getByRole("dialog", { name: "Notification Centre" })).toBeVisible();
    await page.getByRole("button", { name: "Close notifications" }).click();

    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menu", { name: "Account and session actions" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Step 4: View Overview (via header quick-jump search)
    const quickJump = page.locator("#workspace-quick-jump");
    await quickJump.fill("Overview");
    await quickJump.press("Enter");
    await expect(page.getByRole("heading", { name: /Platform Dashboard/i })).toBeVisible();

    // Step 5: Explore Organizations
    await nav.getByRole("button", { name: "Organizations", exact: true }).click();
    await expect(page.getByRole("list", { name: "Organization hierarchy" })).toBeVisible();

    // Step 6: Check Connections
    await nav.getByRole("button", { name: "Connections", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();

    // Step 7 & Step 8: Open Analytics & inspect a released cohort metric
    await nav.getByRole("button", { name: "Analytics", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Deterministic Cohort Measurement & Privacy Release/i })).toBeVisible();
    await page.getByRole("button", { name: /2\. Test n = 10 Valid Release/i }).click();
    await expect(page.getByText(/PRIVACY COMPILER RELEASE APPROVED/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/STATUS: RELEASED/i)).toBeVisible();

    // Step 9: Review / register a hazard
    await nav.getByRole("button", { name: "Hazards & Controls", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Hazard Workspace/i })).toBeVisible();
    await page.getByRole("button", { name: /Use Seeded Baseline/i }).click();
    await page.getByLabel(/New hazard title/i).fill(`Enterprise Journey Hazard ${Date.now()}`);
    await page.getByRole("button", { name: /Register Authoritative Hazard/i }).click();
    await expect(page.getByText(/HAZARD REGISTERED IN AUTHORITATIVE STATE/i)).toBeVisible({ timeout: 10_000 });

    // Step 10: Review its organizational cause
    await page.getByRole("button", { name: "Propose Cause", exact: true }).click();
    await expect(page.getByText(/ORGANIZATIONAL CAUSE PROPOSED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Accept Cause/i }).first().click();
    await expect(page.getByText(/CAUSE STATUS UPDATED: REVIEWED_ACCEPTED/i)).toBeVisible({ timeout: 10_000 });

    // Step 11: Propose a control
    await page.getByRole("button", { name: /Commit Control Draft on Accepted Cause/i }).first().click();
    await expect(page.getByText(/CONTROL DRAFT CREATED/i)).toBeVisible({ timeout: 10_000 });

    // Step 12: Complete required approvals
    await page.getByRole("button", { name: /Approve Control/i }).click();
    await expect(page.getByRole("button", { name: /Start Implementation/i })).toBeVisible({ timeout: 10_000 });

    // Step 13: Record implementation evidence
    await page.getByRole("button", { name: /Start Implementation/i }).click();
    await expect(page.getByText(/IMPLEMENTATION STARTED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Commit Implementation Receipt/i }).click();
    await expect(page.getByText(/IMPLEMENTATION RECEIPT RECORDED/i)).toBeVisible({ timeout: 10_000 });

    // Step 14: Perform verification & set hazard disposition
    await page.getByRole("button", { name: /Pin Verification Plan/i }).click();
    await expect(page.getByText(/VERIFICATION PLAN PINNED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Commit Reviewer Conclusion/i }).click();
    await expect(page.getByText(/VERIFICATION CONCLUDED/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Commit Hazard Disposition/i }).click();
    await expect(page.getByText(/HAZARD DISPOSITION UPDATED/i)).toBeVisible({ timeout: 10_000 });

    // Step 15: Review / export the evidence package
    await page.getByRole("button", { name: /Export Evidence Package/i }).click();
    await expect(page.getByText(/CRYPTOGRAPHIC EVIDENCE PACKAGE EXPORTED/i)).toBeVisible({ timeout: 10_000 });

    // Step 16: Verify evidence integrity independently in browser
    await nav.getByRole("button", { name: "Evidence", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Cryptographic Evidence Verifier/i })).toBeVisible();
    await page.getByRole("button", { name: /Issue & Verify Live Package/i }).click();
    await expect(page.getByText(/VERIFIED: Manifest Hash/i)).toBeVisible({ timeout: 10_000 });

    // Step 17: Explore the AI Assistant
    await nav.getByRole("button", { name: "AI Assistant", exact: true }).click();
    await expect(page.getByTestId("action-provider-mode-badge")).toContainText("Simulation");

    // Step 18: Explore AI Work-Design Risk & Plane B Outcomes
    await nav.getByRole("button", { name: "Outcomes", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Work-Design Outcomes & Governed AI Change/i })).toBeVisible();

    // Step 19: Review administration (Users & Roles requires EMPLOYER_ADMIN; RISK_OWNER is role-gated)
    await expect(nav.getByRole("button", { name: "Users & Roles", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Demo tools" }).click();
    const tokPromise = page.waitForResponse((r) => r.url().includes("/api/v2/auth/token") && r.request().method() === "POST");
    await page.getByLabel(/Effective Domain Role:/i).selectOption("EMPLOYER_ADMIN");
    expect((await tokPromise).status()).toBe(200);
    await page.getByRole("button", { name: "Close demo tools" }).click();

    await nav.getByRole("button", { name: "Users & Roles", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Tenant Admin Console/i })).toBeVisible();

    await nav.getByRole("button", { name: "Policy & Sector", exact: true }).click();
    await expect(page.locator("#sector-pack-tab")).toBeVisible();

    await nav.getByRole("button", { name: "Data Lifecycle", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Jurisdiction Pack in Effect/i })).toBeVisible();

    // Step 20: Review audit records
    await nav.getByRole("button", { name: "Audit Log", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Append-Only Audit Trail/i })).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  });

  test("completes the manual hazard-to-verification workflow cleanly when AI is disabled via kill switch", async ({
    page,
    request
  }) => {
    const supTokRes = await request.post(`${BASE_URL}/api/v2/auth/support-token`, {
      data: { operator: "ops-e2e@zoikoabate.dev" }
    });
    expect(supTokRes.status()).toBe(200);
    const { token: supportToken } = await supTokRes.json();

    try {
      const ksOn = await request.post(`${BASE_URL}/api/v2/ops/kill-switches`, {
        headers: {
          Authorization: `Bearer ${supportToken}`,
          "Idempotency-Key": `e2e-ai-off-${Date.now()}`
        },
        data: {
          scope: "all_ai",
          active: true,
          reason: "Verify complete manual risk workflow with AI disabled"
        }
      });
      expect(ksOn.status()).toBe(200);

      await page.goto(BASE_URL);
      await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });
      const nav = page.getByRole("navigation", { name: "Abate Workspaces" });
      await nav.getByRole("button", { name: "Hazards & Controls", exact: true }).click();

      // Attempting AI explanation shows calm fallback message without breaking manual forms
      await page.getByRole("button", { name: /Generate AI Explanation/i }).click();
      await expect(page.getByText(/disabled|unavailable/i).first()).toBeVisible({ timeout: 10_000 });

      // Complete manual hazard -> cause -> control -> approval -> implementation -> verification
      await page.getByRole("button", { name: /Use Seeded Baseline/i }).click();
      await page.getByLabel(/New hazard title/i).fill(`Manual Only Hazard ${Date.now()}`);
      await page.getByRole("button", { name: /Register Authoritative Hazard/i }).click();
      await expect(page.getByText(/HAZARD REGISTERED IN AUTHORITATIVE STATE/i)).toBeVisible({ timeout: 10_000 });

      await page.getByRole("button", { name: "Propose Cause", exact: true }).click();
      await expect(page.getByText(/ORGANIZATIONAL CAUSE PROPOSED/i)).toBeVisible({ timeout: 10_000 });
      await page.getByRole("button", { name: /Accept Cause/i }).first().click();
      await expect(page.getByText(/CAUSE STATUS UPDATED: REVIEWED_ACCEPTED/i)).toBeVisible({ timeout: 10_000 });

      await page.getByRole("button", { name: /Commit Control Draft on Accepted Cause/i }).first().click();
      await expect(page.getByText(/CONTROL DRAFT CREATED/i)).toBeVisible({ timeout: 10_000 });
      await page.getByRole("button", { name: /Approve Control/i }).click();
      await page.getByRole("button", { name: /Start Implementation/i }).click();
      await page.getByRole("button", { name: /Commit Implementation Receipt/i }).click();
      await page.getByRole("button", { name: /Pin Verification Plan/i }).click();
      await page.getByRole("button", { name: /Commit Reviewer Conclusion/i }).click();
      await expect(page.getByText(/VERIFICATION CONCLUDED/i)).toBeVisible({ timeout: 10_000 });
    } finally {
      await request.post(`${BASE_URL}/api/v2/ops/kill-switches`, {
        headers: {
          Authorization: `Bearer ${supportToken}`,
          "Idempotency-Key": `e2e-ai-restore-${Date.now()}`
        },
        data: {
          scope: "all_ai",
          active: false,
          reason: "Restore AI after E2E fallback verification"
        }
      });
    }
  });
});
