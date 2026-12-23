// frontend/tests/design-system.test.tsx
// Unit tests for Stage 2 design system primitives and fail-closed WorkspaceStrip.
import assert from "node:assert";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Disclosure,
  FormField,
  KpiStrip,
  MetricBarChart,
  PageHeader,
  SearchInput,
  WorkspaceStrip
} from "../src/components/ui";

(globalThis as unknown as { React: typeof React }).React = React;

function run() {
  // 1. Breadcrumbs renders nav landmark and aria-current="page" on last item
  const bcHtml = renderToStaticMarkup(
    React.createElement(Breadcrumbs, {
      items: [
        { label: "Acme Workspace", onClick: () => {} },
        { label: "Workspace" },
        { label: "Organizations" }
      ]
    })
  );
  assert.ok(bcHtml.includes('aria-label="Breadcrumb"'), "Breadcrumbs missing nav aria-label");
  assert.ok(bcHtml.includes('aria-current="page"'), "Breadcrumbs missing aria-current on last item");
  assert.ok(bcHtml.includes("<button"), "Clickable breadcrumb ancestor should render a button");

  // 2. PageHeader renders title, description, badge, and actions
  const phHtml = renderToStaticMarkup(
    React.createElement(PageHeader, {
      title: "Organizations",
      description: "Manage organizational units.",
      badge: React.createElement(Badge, { tone: "aubergine" }, "Plane A"),
      actions: React.createElement("button", { type: "button" }, "Add Unit")
    })
  );
  assert.ok(phHtml.includes("<h1"), "PageHeader defaults to h1");
  assert.ok(phHtml.includes("Manage organizational units."));
  assert.ok(phHtml.includes("Plane A"));
  assert.ok(phHtml.includes("Add Unit"));

  // 3. Card and accent modifier
  const cardHtml = renderToStaticMarkup(
    React.createElement(Card, { title: "Summary", accent: true }, React.createElement("p", null, "Body"))
  );
  assert.ok(cardHtml.includes("ds-card--accent"));
  assert.ok(cardHtml.includes("Summary"));

  // 4. FormField renders label, required marker, and error alert
  const ffHtml = renderToStaticMarkup(
    React.createElement(
      FormField,
      { htmlFor: "org-name", label: "Unit Name", required: true, error: "Name is required" },
      React.createElement("input", { id: "org-name" })
    )
  );
  assert.ok(ffHtml.includes('for="org-name"'));
  assert.ok(ffHtml.includes('role="alert"'));
  assert.ok(ffHtml.includes('aria-describedby="org-name-error"'), "FormField must wire aria-describedby to error id");
  assert.ok(ffHtml.includes('aria-invalid="true"'), "FormField must mark invalid inputs");
  assert.ok(ffHtml.includes("Name is required"));

  // 4b. Button, KpiStrip, and Disclosure primitives
  const btnHtml = renderToStaticMarkup(
    React.createElement(Button, { variant: "primary" }, "Create Unit")
  );
  assert.ok(btnHtml.includes("ds-btn--primary") && btnHtml.includes("Create Unit"));

  const kpiHtml = renderToStaticMarkup(
    React.createElement(KpiStrip, {
      items: [{ id: "k1", label: "Active Units", value: "12", planeLabel: "Risk assurance" }]
    })
  );
  assert.ok(kpiHtml.includes("Active Units") && kpiHtml.includes("Risk assurance"));

  const discHtml = renderToStaticMarkup(
    React.createElement(Disclosure, { summary: "How this works" }, React.createElement("p", null, "Plain explanation."))
  );
  assert.ok(discHtml.includes("<details") && discHtml.includes("How this works"));

  // 5. MetricBarChart masks suppressed values (never leaks underlying number)
  const chartHtml = renderToStaticMarkup(
    React.createElement(MetricBarChart, {
      ariaLabel: "Cohort metric comparison",
      items: [
        { id: "a", label: "Division A", value: 42, formattedValue: "42%" },
        { id: "b", label: "Small Unit", value: 7, formattedValue: "7%", suppressed: true }
      ]
    })
  );
  assert.ok(chartHtml.includes("42%"), "Visible value should render");
  assert.ok(chartHtml.includes("UNAVAILABLE"), "Suppressed item must render UNAVAILABLE");
  assert.ok(!chartHtml.includes("7%"), "Suppressed item must never leak numeric value");

  // 6. SearchInput renders clear button only when non-empty
  const emptySearch = renderToStaticMarkup(
    React.createElement(SearchInput, { value: "", onChange: () => {}, ariaLabel: "Search" })
  );
  const filledSearch = renderToStaticMarkup(
    React.createElement(SearchInput, { value: "audit", onChange: () => {}, ariaLabel: "Search" })
  );
  assert.ok(!emptySearch.includes("Clear search"));
  assert.ok(filledSearch.includes("Clear search"));

  // 7. WorkspaceStrip fails closed when allowedNav is null (no quick-jump input)
  const closedStrip = renderToStaticMarkup(
    React.createElement(WorkspaceStrip, {
      activeTab: "dashboard",
      allowedNav: null,
      devTokenEnabled: false,
      sectorPackActive: false,
      onSelectTab: () => {}
    })
  );
  assert.ok(!closedStrip.includes("workspace-quick-jump"), "Quick-jump must stay hidden when allowedNav is null");

  const openStrip = renderToStaticMarkup(
    React.createElement(WorkspaceStrip, {
      activeTab: "analytics",
      allowedNav: ["DASHBOARD", "COHORT_ANALYTICS"],
      devTokenEnabled: false,
      sectorPackActive: false,
      tenantName: "Northwind",
      onSelectTab: () => {}
    })
  );
  assert.ok(openStrip.includes("workspace-quick-jump"), "Quick-jump renders when allowedNav is populated");
  assert.ok(openStrip.includes("Northwind"));
  assert.ok(openStrip.includes("Analytics"));

  console.log("✔ Design system unit tests PASSED (7 checks).");
}

run();
