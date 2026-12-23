// tests/e2e/organizations.spec.ts
// Playwright End-to-End Test (Guide §F.8, Page 20)
// Validates end-to-end user intent: login, idempotent organization creation, retry replay, conflict detection, and cross-tenant isolation.

import { test, expect } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";
const TENANT_B_ID = "00000000-0000-4000-b000-00000000000b";

test.describe("Organizations & Tenant Isolation E2E", () => {
  test("idempotent create, replay, conflict guard, and tenant isolation across Tenant A and Tenant B", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.waitForLoadState("domcontentloaded");

    // 1. Ensure workspace navigation is ready before issuing commands
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });

    // Click Organizations tab
    await page.locator("nav.tabs-navigation").getByRole("button", { name: "Organizations", exact: true }).click();

    const testOrgName = `Litigation Practice ${Date.now()}`;
    await page.getByLabel("Unit name").fill(testOrgName);

    const createBtn = page.getByRole("button", { name: "Add unit" });
    await expect(createBtn).toBeEnabled({ timeout: 10_000 });
    await createBtn.click();

    // Verify record appears once in Tenant A list
    await expect(page.getByText(/Added organizational unit/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("list", { name: "Organization hierarchy" }).getByText(testOrgName)).toHaveCount(1);

    // Open "How this works" disclosure for replay & conflict checks
    await page.getByText("How this works — request safety & validation").click();

    // 2. Replay exact same request (idempotent 200 replay)
    const replayBtn = page.getByRole("button", { name: "Replay identical request" });
    await expect(replayBtn).toBeVisible();
    await replayBtn.click();
    await expect(page.getByRole("list", { name: "Organization hierarchy" }).getByText(testOrgName)).toHaveCount(1);

    // 3. Tamper payload with same idempotency key (expects 409 conflict warning)
    const tamperBtn = page.getByRole("button", { name: "Test conflict with changed name" });
    await expect(tamperBtn).toBeVisible();
    await tamperBtn.click();
    await expect(page.getByText(/409 CONFLICT: Idempotency Key collision/i)).toBeVisible({ timeout: 10_000 });

    // 4. Switch to Tenant B (Beacon Chambers) via sidebar tenant switcher card
    const tenantSelector = page.getByLabel("Active workspace");
    await tenantSelector.selectOption(TENANT_B_ID);
    await expect(page.getByText(/Active Tenant Organizations \(Beacon Chambers/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("list", { name: "Organization hierarchy" }).getByText(testOrgName)).toHaveCount(0);
  });
});
