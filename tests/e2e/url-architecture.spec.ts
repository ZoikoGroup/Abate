// tests/e2e/url-architecture.spec.ts
// Browser E2E & WCAG 2.1 AA Accessibility verification for ZAB-WEB-URL-001 v1.0 URL Path Architecture.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://127.0.0.1:5173";
const BACKEND_URL = `http://127.0.0.1:${process.env.PLAYWRIGHT_BACKEND_PORT || (process.env.CI ? "5000" : "5055")}`;

test.describe("URL Path Architecture (ZAB-WEB-URL-001) & WCAG 2.1 AA E2E", () => {
  test("redirects /platform/overview -> /platform, strips tracking params from canonical, emits JSON-LD, and passes Axe WCAG 2.1 AA", async ({ page }) => {
    await page.goto(`${BASE_URL}/platform/overview`);
    await page.waitForLoadState("domcontentloaded");

    await expect(page).toHaveURL(/\/platform$/);
    await expect(page.getByRole("heading", { level: 1, name: /Platform Overview/i })).toBeVisible({ timeout: 10_000 });

    // Verify canonical + index, follow + JSON-LD structured data
    await page.goto(`${BASE_URL}/platform?utm_source=e2e&utm_campaign=audit&page=1`);
    await page.waitForLoadState("domcontentloaded");
    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots).toBe("index, follow");
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical).toBe("https://zoikoabate.com/platform");
    const ldText = await page.locator("#abate-structured-data").textContent();
    expect(ldText).toContain("BreadcrumbList");

    // Cookie consent modal opens in-place without navigating to removed /cookie-settings URL
    const cookieBtn = page.getByRole("button", { name: /Cookie Settings/i });
    await expect(cookieBtn).toBeVisible();
    await cookieBtn.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/platform");
    await page.getByRole("button", { name: /Save Preferences/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // WCAG 2.1 AA accessibility check (0 serious/critical violations)
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(blocking, `Unexpected serious/critical WCAG violations on /platform: ${JSON.stringify(blocking)}`).toEqual([]);
  });

  test("returns real 404 with noindex (and no redirect to /) for /pricing, /cookie-settings, /vault/private, and unknown paths", async ({ page }) => {
    for (const blockedPath of ["/pricing", "/cookie-settings", "/vault/private", "/not-a-real-abate-route"]) {
      await page.goto(`${BASE_URL}${blockedPath}`);
      await page.waitForLoadState("domcontentloaded");

      expect(new URL(page.url()).pathname).toBe(blockedPath);
      await expect(page.getByRole("heading", { level: 1, name: /Page Not Found/i })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/HTTP 404/i)).toBeVisible();

      const robots = await page.locator('meta[name="robots"]').getAttribute("content");
      expect(robots).toBe("noindex, nofollow");
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    }

    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(blocking, `Unexpected serious/critical WCAG violations on 404 screen: ${JSON.stringify(blocking)}`).toEqual([]);
  });

  test("deep-links /app/risk-assurance directly to Hazards & Controls tab with noindex", async ({ page }) => {
    await page.goto(`${BASE_URL}/app/risk-assurance`);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("navigation", { name: "Abate Workspaces" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: /Hazard Workspace/i })).toBeVisible({ timeout: 10_000 });

    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots).toBe("noindex, nofollow");
  });

  test("serves technical discovery files /robots.txt, /.well-known/security.txt, and /sitemap.xml", async ({ page }) => {
    const robotsRes = await page.request.get(`${BASE_URL}/robots.txt`);
    expect(robotsRes.status()).toBe(200);
    expect(await robotsRes.text()).toContain("Sitemap: https://zoikoabate.com/sitemap.xml");

    const sitemapRes = await page.request.get(`${BASE_URL}/sitemap.xml`);
    expect(sitemapRes.status()).toBe(200);
    expect(await sitemapRes.text()).toContain("<urlset");

    const secRes = await page.request.get(`${BACKEND_URL}/.well-known/security.txt`);
    expect(secRes.status()).toBe(200);
    expect(await secRes.text()).toContain("security@zoikoabate.com");
  });
});
