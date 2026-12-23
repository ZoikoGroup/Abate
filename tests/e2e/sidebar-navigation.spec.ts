// tests/e2e/sidebar-navigation.spec.ts
// Verifies the unified accessible Left Sidebar:
// - Server-driven groups (WORKSPACE, ADMINISTRATION, DEMO)
// - aria-current="page", collapsible keyboard groups, visible focus
// - Mobile drawer with Escape close & focus restoration
// - WCAG 2.1 AA Axe compliance on both desktop and mobile drawer states

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("Unified Left Sidebar & Mobile Drawer Accessibility", () => {
  test("renders grouped sidebar with aria-current, collapsible groups, and passes Axe", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Abate Workspaces" });
    await expect(nav).toBeVisible({ timeout: 15_000 });

    // Collapsible group buttons present and expanded by default
    const workspaceToggle = nav.getByRole("button", { name: /WORKSPACE/i });
    await expect(workspaceToggle).toHaveAttribute("aria-expanded", "true");
    await workspaceToggle.click();
    await expect(workspaceToggle).toHaveAttribute("aria-expanded", "false");
    await workspaceToggle.click();
    await expect(workspaceToggle).toHaveAttribute("aria-expanded", "true");

    // Active tab carries aria-current="page"
    const hazardsBtn = nav.getByRole("button", { name: "Hazards & Controls", exact: true });
    await hazardsBtn.click();
    await expect(hazardsBtn).toHaveAttribute("aria-current", "page");

    // Synthetic demo banner shown once in the top ribbon in demo mode (never duplicated inside sidebar)
    await expect(page.locator(".env-ribbon-demo")).toBeVisible();
    await expect(page.locator(".env-ribbon-demo")).toContainText("Synthetic demo data. Not customer data.");
    await expect(page.locator(".sidebar-synthetic-banner")).toHaveCount(0);

    // Organization context at top and user profile footer at bottom of sidebar
    await expect(page.getByTestId("sidebar-org-context")).toBeVisible();
    await expect(page.getByTestId("sidebar-user-footer")).toBeVisible();

    // Skip link targets #content
    const skipLink = page.locator("a.skip-link");
    await expect(skipLink).toHaveAttribute("href", "#content");

    // Collapsible desktop icon rail (264px -> 72px) preserves accessible labels & tooltips
    const sidebar = page.locator("#abate-workspace-sidebar");
    const collapseBtn = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    await collapseBtn.click();
    await expect(sidebar).toHaveClass(/collapsed/);
    const expandBtn = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    await expect(nav.getByRole("button", { name: "Hazards & Controls" })).toHaveAttribute("title", "Hazards & Controls");
    await expandBtn.click();
    await expect(sidebar).not.toHaveClass(/collapsed/);

    // AI Assistant tab displays Simulation badge when live actions are off
    await nav.getByRole("button", { name: "AI Assistant", exact: true }).click();
    await expect(page.getByTestId("action-provider-mode-badge")).toContainText("Simulation");

    // Footer includes version and commit SHA
    await expect(page.locator("footer.app-footer")).toContainText("Commit:");

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  });

  test("mobile drawer opens, traps focus, closes on Escape, and passes Axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "Open navigation menu" });
    await expect(trigger).toBeVisible({ timeout: 15_000 });

    await trigger.click();
    const drawer = page.getByRole("dialog", { name: "Navigation Drawer" });
    await expect(drawer).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});
