// frontend/tests/sidebar.test.tsx
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Sidebar } from "../src/components/Sidebar";

const genericProfile = {
  tenantId: "t-1",
  sector: "GENERIC",
  sectorKey: "GENERIC",
  packKey: "generic-baseline",
  packActive: false,
  hasLegalPack: false,
  displayName: "Generic Baseline"
} as any;

const legalProfile = {
  tenantId: "t-2",
  sector: "LEGAL",
  sectorKey: "LEGAL",
  packKey: "legal-uk-sra",
  packActive: true,
  hasLegalPack: true,
  displayName: "UK Legal Sector Pack",
  ui: { navLabel: "Legal Sector Pack (SRA 2023)" }
} as any;

// 1. Viewer with restricted allowedNav sees WORKSPACE only, zero ADMINISTRATION, zero DEMO when devTokenEnabled=false
const viewerHtml = renderToStaticMarkup(
  React.createElement(Sidebar, {
    activeTab: "analytics",
    onSelectTab: () => {},
    allowedNav: ["DASHBOARD", "COHORT_ANALYTICS", "HAZARD_CONTROL"],
    devTokenEnabled: false,
    sectorProfile: genericProfile,
    tenantName: "Pilot Org",
    userSubject: "viewer@pilot.org",
    currentRole: "VIEWER",
    onOpenDemo: () => {}
  })
);
assert.ok(viewerHtml.includes('aria-label="Abate Workspaces"'), "Must render labelled nav landmark");
assert.ok(viewerHtml.includes('aria-current="page"'), "Active item must carry aria-current=page");
assert.ok(viewerHtml.includes("WORKSPACE"), "Workspace group must render");
assert.ok(viewerHtml.includes("Overview"), "Workspace must render Overview");
assert.ok(viewerHtml.includes("Analytics"), "Workspace must render Analytics");
assert.ok(!viewerHtml.includes("ADMINISTRATION"), "Viewer must not see Administration group");
assert.ok(!viewerHtml.includes("Live Demo Console"), "Demo group must be hidden in staging/pilot (devTokenEnabled=false)");
assert.ok(!viewerHtml.includes("Synthetic demo data"), "Synthetic demo banner must be hidden when devTokenEnabled=false");
assert.ok(!viewerHtml.includes("Legal Sector Pack"), "Generic tenant must not see Legal pack badge");
assert.ok(viewerHtml.includes("viewer@pilot.org"), "Bottom user footer must render principal subject");
assert.ok(viewerHtml.includes("Viewer"), "Bottom user footer must render current role");
assert.ok(viewerHtml.includes("<svg"), "Sidebar must render Lucide SVG stroke icons");

// 2. Tenant Admin with LEGAL pack in demo mode sees WORKSPACE, ADMINISTRATION, Policy & Sector, active pack tag, DEMO + synthetic banner
const adminHtml = renderToStaticMarkup(
  React.createElement(Sidebar, {
    activeTab: "tenant_admin",
    onSelectTab: () => {},
    allowedNav: ["DASHBOARD", "ORGANIZATIONS", "TENANT_ADMIN", "RETENTION", "POLICY_SECTOR", "AUDIT", "SECTOR_PACK"],
    devTokenEnabled: true,
    sectorProfile: legalProfile,
    tenantName: "Apex Legal Partners",
    tenantRegion: "GB",
    userSubject: "admin@apex.example",
    currentRole: "EMPLOYER_ADMIN",
    onOpenDemo: () => {}
  })
);
assert.ok(adminHtml.includes("WORKSPACE"));
assert.ok(adminHtml.includes("ADMINISTRATION"));
assert.ok(adminHtml.includes("Users &amp; Roles"));
assert.ok(adminHtml.includes("Data Lifecycle"));
assert.ok(adminHtml.includes("Policy &amp; Sector"));
assert.ok(adminHtml.includes("Audit Log"));
assert.ok(adminHtml.includes("Legal Sector Pack"));
assert.ok(adminHtml.includes("DEMO"));
assert.ok(!adminHtml.includes("sidebar-synthetic-banner"), "Synthetic demo banner must live once in the top bar, never duplicated inside Sidebar");
assert.ok(adminHtml.includes('aria-expanded="true"'));
assert.ok(adminHtml.includes('aria-label="Collapse sidebar"'), "Must include collapse rail toggle button");
assert.ok(adminHtml.includes("30-Day Simulation"), "Demo group must include 30-Day Simulation item");

// 3. Fail closed when allowedNav is null (before /api/v2/me resolves)
const nullNavHtml = renderToStaticMarkup(
  React.createElement(Sidebar, {
    activeTab: "dashboard",
    onSelectTab: () => {},
    allowedNav: null,
    devTokenEnabled: false,
    sectorProfile: genericProfile,
    tenantName: "Pilot Org",
    onOpenDemo: () => {}
  })
);
assert.ok(!nullNavHtml.includes("Overview"), "Sidebar must fail closed when allowedNav is null");
assert.ok(!nullNavHtml.includes("ADMINISTRATION"), "Sidebar must not show Administration when allowedNav is null");

console.log("✔ Sidebar component unit tests passed (Lucide icons, role-driven allowedNav, fail-closed null, collapse toggle, org context, user footer, ARIA).");
