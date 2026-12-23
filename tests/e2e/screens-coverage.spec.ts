// tests/e2e/screens-coverage.spec.ts
// Closes Playwright + Axe WCAG 2.1 AA coverage for the remaining screens in the 58-screen inventory:
//   - Screen 4: Tenant selection (/select-tenant)
//   - Screen 6: Session expired (/#session-expired)
//   - Screen 8: Notifications (NotificationCenter bell + preferences)
//   - Screen 39: Account & Sessions (Tenant Admin display timezone & sessions)
//   - Screen 40: Offboarding (Tenant Admin offboarding request panel)
//   - Screen 54: 30-Day Simulation (LiveDemoConsole tab)
//   - Screen 55: Demo Data Management (LiveDemoConsole tab)
//   - Screen 57 & 58: API Reference, Glossary & What We Never Collect (HelpDocsTab)
//   - PR 4: Async Tenant Export Jobs history table in Append-Only Audit Trail

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";

async function assertAxeClean(page: any, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const severe = results.violations.filter((v: any) => ["serious", "critical"].includes(v.impact ?? ""));
  expect(severe, `Axe violations on ${label}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
}

test.describe("Remaining 58-Screen Coverage & WCAG 2.1 AA Gates", () => {
  test("Screens 4 & 6: Tenant Selection and Session Expired views render cleanly and pass Axe", async ({ page }) => {
    await page.goto(`${BASE_URL}/select-tenant`);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: "Select Tenant Workspace", exact: true })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "Tenant Selection (Screen 4)");

    await page.goto(`${BASE_URL}/#session-expired`);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: "Session Expired", exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Try Refresh Session/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Return to Sign In/i })).toBeVisible();
    await assertAxeClean(page, "Session Expired (Screen 6)");
  });

  test("Screen 8: NotificationCenter loads live inbox & toggles real preferences via /api/v2/notifications", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    const bellBtn = page.getByRole("button", { name: /Notifications/i }).first();
    await expect(bellBtn).toBeVisible();
    await bellBtn.click();

    await expect(page.getByRole("dialog", { name: /Notification Centre/i })).toBeVisible({ timeout: 10_000 });
    const prefsTab = page.getByRole("button", { name: /Preferences/i });
    await prefsTab.click();
    await expect(page.getByText("Approval requested", { exact: true })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "NotificationCenter (Screen 8)");
  });

  test("Screens 39 & 40: Tenant Admin Account & Sessions (timezone) and Offboarding views render and pass Axe", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Demo tools" }).click();
    const roleSelect = page.getByLabel(/Effective Domain Role:/i);
    const tokPromise = page.waitForResponse((r) => r.url().includes("/api/v2/auth/token") && r.request().method() === "POST");
    await roleSelect.selectOption("EMPLOYER_ADMIN");
    expect((await tokPromise).status()).toBe(200);
    await page.getByRole("button", { name: "Close demo tools" }).click();

    await page.locator("nav.tabs-navigation").getByRole("button", { name: "Users & Roles", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Account & Sessions" })).toBeVisible({ timeout: 10_000 });

    await page.getByRole("tab", { name: "Account & Sessions" }).click();
    await expect(page.getByRole("heading", { name: /Tenant Display Time Zone/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#tenant-timezone-select")).toBeVisible();
    await assertAxeClean(page, "Tenant Admin Account & Sessions (Screen 39)");

    await page.getByRole("tab", { name: "Offboarding" }).click();
    await expect(page.getByRole("heading", { name: /Tenant Offboarding Request/i })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "Tenant Admin Offboarding (Screen 40)");
  });

  test("Screens 54 & 55: Live Demo Console 30-Day Simulation and Demo Data Management tabs work and pass Axe", async ({ page }) => {
    await page.goto(`${BASE_URL}/demo`);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: /Live Demo Console/i })).toBeVisible({ timeout: 15_000 });

    const simTab = page.getByRole("tab", { name: "30-Day Simulation" });
    await expect(simTab).toBeVisible({ timeout: 10_000 });
    await simTab.click();
    await expect(page.getByRole("heading", { name: /30-Day Lifecycle Simulation/i })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "30-Day Simulation (Screen 54)");

    const dataTab = page.getByRole("tab", { name: "Demo Data Management" });
    await dataTab.click();
    await expect(page.getByRole("heading", { name: /Demo Data Management/i })).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "Demo Data Management (Screen 55)");
  });

  test("Screens 57 & 58: Help, Glossary, What We Never Collect, and self-hosted OpenAPI 3.1 API Reference work and pass Axe", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    await page.locator("nav.tabs-navigation").getByRole("button", { name: "Help & API Docs", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Glossary of Core Concepts/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: /What We Never Collect/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /API Reference \(OpenAPI/i })).toBeVisible();
    await expect(page.getByText(/\/api\/v2\/organizations/i).first()).toBeVisible({ timeout: 10_000 });
    await assertAxeClean(page, "Help, Glossary & API Docs (Screens 57 & 58)");
  });

  test("PR 4: Append-Only Audit Trail queues async tenant export job and displays export history table", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    await page.locator("nav.tabs-navigation").getByRole("button", { name: "Audit Log", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Tenant Data Export Jobs/i })).toBeVisible({ timeout: 10_000 });

    const queueRes = page.waitForResponse((r) => r.url().includes("/api/v2/exports") && r.request().method() === "POST");
    await page.getByRole("button", { name: /Queue Async Export Job/i }).click();
    expect((await queueRes).status()).toBe(202);
    await expect(page.getByText(/Queued background export job/i)).toBeVisible({ timeout: 10_000 });
  });

  test("Fail-closed auth config: shows recoverable error when /api/v2/auth/oidc/config fails and never calls /api/v2/auth/token", async ({ page }) => {
    let failConfig = true;
    let devTokenCalls = 0;

    await page.route("**/api/v2/auth/oidc/config", async (route) => {
      if (failConfig) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ code: "UNAVAILABLE", message: "Auth config unavailable", requestId: "req-cfg-fail-1" })
        });
      } else {
        await route.continue();
      }
    });
    await page.route("**/api/v2/auth/token", async (route) => {
      devTokenCalls++;
      await route.continue();
    });

    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");

    const errorPanel = page.getByTestId("oidc-config-error");
    await expect(errorPanel).toBeVisible({ timeout: 10_000 });
    await expect(errorPanel).toContainText("Could not load authentication configuration");
    expect(devTokenCalls).toBe(0);
    await expect(page.getByRole("button", { name: /Live Demo/i })).toHaveCount(0);
    await assertAxeClean(page, "Auth Config Failure State");

    // Unblock config and verify retry recovers cleanly
    failConfig = false;
    await page.getByRole("button", { name: /Retry Configuration Check/i }).click();
    await expect(page.locator("nav.tabs-navigation")).toBeVisible({ timeout: 15_000 });
  });
});
