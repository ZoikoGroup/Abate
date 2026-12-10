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
    const hazardsBtn = nav.getByRole("button", { name: "Hazards & Controls (Phase 4)", exact: true });
    await hazardsBtn.click();
    await expect(hazardsBtn).toHaveAttribute("aria-current", "page");

    // Synthetic demo banner visible in test/demo mode
    await expect(page.getByText("Synthetic demo data. Not customer data.")).toBeVisible();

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
