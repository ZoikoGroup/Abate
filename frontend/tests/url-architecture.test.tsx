// frontend/tests/url-architecture.test.tsx
// Unit tests for ZAB-WEB-URL-001 URL Path Architecture & Phase 3/4 standalone UI components.
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  resolveUrlPath,
  buildCanonicalUrl,
  PUBLIC_PAGE_CATALOG
} from "../src/routing/urlArchitecture";
import { CohortResult } from "../src/components/CohortResult";
import { ApproveButton } from "../src/components/ApproveButton";
import { NotFoundScreen } from "../src/components/NotFoundScreen";
import { PublicSitePage } from "../src/components/PublicSitePage";

// 1. Canonicalization & redirects
const overviewRedirect = resolveUrlPath("/platform/overview");
assert.strictEqual(overviewRedirect.kind, "redirect", "/platform/overview must redirect");
assert.strictEqual(overviewRedirect.redirectTo, "/platform", "/platform/overview must redirect to /platform");
assert.strictEqual(overviewRedirect.noindex, true, "Redirect source must be noindex");

const trailingSlash = resolveUrlPath("/Platform/");
assert.strictEqual(trailingSlash.kind, "redirect", "Uppercase/trailing slash must canonicalize");
assert.strictEqual(trailingSlash.redirectTo, "/platform");

assert.strictEqual(
  buildCanonicalUrl("/platform", "?utm_source=linkedin&utm_medium=social&ref=keep"),
  "https://zoikoabate.com/platform?ref=keep",
  "Tracking params must be stripped from canonical URL while preserving meaningful params"
);

assert.strictEqual(
  buildCanonicalUrl("/resources/guides", "?page=1&utm_campaign=launch"),
  "https://zoikoabate.com/resources/guides",
  "page=1 must canonicalize to the collection root"
);
assert.strictEqual(
  buildCanonicalUrl("/resources/guides", "?page=2&utm_source=x"),
  "https://zoikoabate.com/resources/guides?page=2",
  "page>=2 must remain self-canonical"
);

// 2. Unpublished / Excluded / Removed paths return real 404 (noindex)
for (const blocked of ["/pricing", "/cookie-settings", "/vault", "/vault/private", "/does-not-exist-xyz"]) {
  const r = resolveUrlPath(blocked);
  assert.strictEqual(r.kind, "not_found", `${blocked} must return real 404`);
  assert.strictEqual(r.noindex, true, `404 ${blocked} must be noindex`);
}

// 3. P0/P1 public indexable pages resolve cleanly
for (const pub of [
  "/platform",
  "/platform/integrations",
  "/platform/integrations/zoikotime",
  "/risk-assurance",
  "/work-design-outcomes",
  "/ai-work-design/overview",
  "/solutions/law-firms",
  "/how-it-works",
  "/trust",
  "/trust/practice-vault-separation",
  "/security",
  "/faqs",
  "/resources/webinars",
  "/resources/case-studies",
  "/request-pilot",
  "/contact/procurement",
  "/partners",
  "/about",
  "/privacy",
  "/terms",
  "/cookies",
  "/accessibility",
  "/sitemap"
]) {
  const r = resolveUrlPath(pub);
  assert.strictEqual(r.kind, "public_page", `${pub} must resolve as public_page`);
  assert.strictEqual(r.noindex, false, `${pub} must be indexable`);
}

// 4. Restricted / Auth / Confirmation / Employer App routes are strictly noindex
for (const restricted of [
  "/login",
  "/verify-email",
  "/auth/verify",
  "/forgot-password",
  "/reset-password",
  "/access-denied",
  "/session-expired",
  "/auth/sso",
  "/auth/callback/okta",
  "/invite/accept",
  "/app/select-organization",
  "/app",
  "/app/risk-assurance",
  "/app/risk-assurance/hazards/new",
  "/app/risk-assurance/controls",
  "/app/risk-assurance/reviews",
  "/app/work-design-outcomes",
  "/app/ai-work-design",
  "/app/settings/audit-log",
  "/app/billing/checkout",
  "/app/billing/checkout/return",
  "/participate",
  "/participate/confirmation",
  "/request-demo/confirmation",
  "/request-pilot/confirmation",
  "/contact/confirmation",
  "/communications/unsubscribe",
  "/trust/data-rights/request",
  "/security/review-request",
  "/resources/search",
  "/resources/downloads/assurance-guide.pdf",
  "/campaigns/q4-briefing",
  "/campaigns/q4-briefing/confirmation",
  "/legal/archive/terms/v1.0"
]) {
  const r = resolveUrlPath(restricted);
  assert.strictEqual(r.noindex, true, `${restricted} must carry noindex`);
}

// 5. Employer App deep-link tab resolution & static-before-ID precedence
assert.strictEqual(resolveUrlPath("/app").tab, "dashboard");
assert.strictEqual(resolveUrlPath("/app/integrations/receipts").tab, "ingestion");
assert.strictEqual(resolveUrlPath("/app/integrations/receipts").entityId, undefined, "Static /receipts must match before {connection-id}");
assert.strictEqual(resolveUrlPath("/app/integrations/conn-42").entityId, "conn-42");
assert.strictEqual(resolveUrlPath("/app/insights/rel-123").tab, "analytics");
assert.strictEqual(resolveUrlPath("/app/risk-assurance/controls").entityId, undefined, "Static /controls must match before {id}");
assert.strictEqual(resolveUrlPath("/app/risk-assurance/controls/ctrl-1/verification").tab, "hazards");
assert.strictEqual(resolveUrlPath("/app/work-design-outcomes").tab, "outcomes");
assert.strictEqual(resolveUrlPath("/app/ai-proposals/run-1").tab, "ai");
assert.strictEqual(resolveUrlPath("/app/settings/audit-log").tab, "audit");
assert.strictEqual(resolveUrlPath("/app/billing/checkout").tab, "operations");

// 6. Phase 3 CohortResult renders all 3 discriminated states with zero hidden counts
const unavailHtml = renderToStaticMarkup(
  React.createElement(CohortResult, { release: { status: "UNAVAILABLE", code: "NOT_AVAILABLE" } })
);
assert.ok(unavailHtml.includes("Not available") && !unavailHtml.includes("10") && !unavailHtml.includes("9"), "UNAVAILABLE must never expose counts");

const staleHtml = renderToStaticMarkup(
  React.createElement(CohortResult, {
    release: { status: "STALE", releaseId: "r-1", asOf: "2026-03-30", reason: "SUPERSEDED" }
  })
);
assert.ok(staleHtml.includes("Out of date") && staleHtml.includes("SUPERSEDED"));

const releasedHtml = renderToStaticMarkup(
  React.createElement(CohortResult, {
    release: {
      status: "RELEASED",
      releaseId: "r-2",
      plane: "A",
      metricId: "BOUNDARY_INTRUSION_SHARE",
      metricName: "Boundary Intrusion Share",
      version: 1,
      value: 25,
      unit: "percent",
      cohortRef: "cohort:abc123",
      periodStart: "2026-03-02",
      periodEnd: "2026-03-30",
      quality: "VALID",
      releasedAt: "2026-03-30T00:00:00Z",
      freshness: "FRESH",
      interpretation: "Cohort working pattern.",
      limits: "Not an individual score.",
      assuranceLabel: "Plane A"
    }
  })
);
assert.ok(releasedHtml.includes("25%") && releasedHtml.includes("What this does not mean"));

// 7. Phase 4 ApproveButton enforces server allowedActions
const hiddenApprove = renderToStaticMarkup(
  React.createElement(ApproveButton, {
    control: { id: "c1", version: 4, allowedActions: ["view"] },
    token: "tok"
  })
);
assert.strictEqual(hiddenApprove, "", "ApproveButton must render nothing when approve is not in allowedActions");

const visibleApprove = renderToStaticMarkup(
  React.createElement(ApproveButton, {
    control: { id: "c1", version: 4, allowedActions: ["approve"] },
    token: "tok"
  })
);
assert.ok(visibleApprove.includes("Approve version 4"), "ApproveButton must show exact version bound");

// 8. PublicSitePage & NotFoundScreen render cleanly with accessible landmarks
const sitemapEntry = PUBLIC_PAGE_CATALOG.find((p) => p.path === "/sitemap")!;
const sitemapHtml = renderToStaticMarkup(
  React.createElement(PublicSitePage, { page: sitemapEntry, onNavigate: () => {} })
);
assert.ok(sitemapHtml.includes("HTML Sitemap") && sitemapHtml.includes("Cookie Settings"));

const notFoundHtml = renderToStaticMarkup(
  React.createElement(NotFoundScreen, { path: "/pricing", onNavigate: () => {} })
);
assert.ok(notFoundHtml.includes("HTTP 404") && notFoundHtml.includes("/pricing"));

// 9. Step 2: Organization Admin & Platform Operations separate login and guarded routes
const adminLoginRoute = resolveUrlPath("/admin/login");
assert.strictEqual(adminLoginRoute.kind, "admin_login");
assert.strictEqual(adminLoginRoute.noindex, true);

const adminUsersRoute = resolveUrlPath("/admin/users");
assert.strictEqual(adminUsersRoute.kind, "admin_workspace");
assert.strictEqual(adminUsersRoute.tab, "tenant_admin");
assert.strictEqual(adminUsersRoute.noindex, true);

const opsHealthRoute = resolveUrlPath("/ops/health");
assert.strictEqual(opsHealthRoute.kind, "ops_workspace");
assert.strictEqual(opsHealthRoute.tab, "operations");
assert.strictEqual(opsHealthRoute.noindex, true);

console.log("[SUCCESS] URL Path Architecture (ZAB-WEB-URL-001) & Phase 3/4 UI unit tests PASSED.");
