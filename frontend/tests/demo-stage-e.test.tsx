// frontend/tests/demo-stage-e.test.tsx
// Unit tests for Stage E Demo & Operational screens (Screens 53–55).
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Simulation30dPanel } from "../src/components/Demo/Simulation30dPanel";
import { DemoDataManagementPanel } from "../src/components/Demo/DemoDataManagementPanel";

(globalThis as unknown as { React: typeof React }).React = React;

function run() {
  // 1. LiveDemoConsole wires Screens 53 (Guided), 54 (30-Day Simulation), and 55 (Demo Data Management)
  const here = path.dirname(fileURLToPath(import.meta.url));
  const consoleSrc = fs.readFileSync(path.resolve(here, "../src/components/Demo/LiveDemoConsole.tsx"), "utf8");
  assert.ok(consoleSrc.includes("Simulation30dPanel"), "LiveDemoConsole must render Simulation30dPanel (Screen 54)");
  assert.ok(consoleSrc.includes("DemoDataManagementPanel"), "LiveDemoConsole must render DemoDataManagementPanel (Screen 55)");
  assert.ok(consoleSrc.includes('role="tablist"'), "LiveDemoConsole mode switcher must use accessible tablist");
  assert.ok(consoleSrc.includes("Guided Demo (12 Steps)"), "LiveDemoConsole must keep Guided Demo as default mode");

  // 2. Simulation30dPanel (Screen 54) renders all 5 day-range lifecycle phases, synthetic label, and CLI note
  const simHtml = renderToStaticMarkup(React.createElement(Simulation30dPanel, {}));
  assert.ok(simHtml.includes("30-Day Lifecycle Simulation (Scripted Real HTTP)"));
  assert.ok(simHtml.includes("SIMULATION · SYNTHETIC DATA"));
  assert.ok(simHtml.includes("Days 1–5"));
  assert.ok(simHtml.includes("Days 26–30"));
  assert.ok(simHtml.includes("Run 30-Day Simulation"));
  assert.ok(simHtml.includes("sim-30d"));

  // 3. DemoDataManagementPanel (Screen 55) renders synthetic notice, reset, inspect, drain & health controls
  const dataHtml = renderToStaticMarkup(
    React.createElement(DemoDataManagementPanel, {
      activeOrgName: "Apex Test Unit",
      activeIdempotencyKey: "idem-12345678-aaaa",
      onResetLocalDemo: () => {}
    })
  );
  assert.ok(dataHtml.includes("Demo Data Management (Sandbox Only)"));
  assert.ok(dataHtml.includes("SYNTHETIC DEMO ENVIRONMENT"));
  assert.ok(dataHtml.includes("Reset Demo Session"));
  assert.ok(dataHtml.includes("Inspect Seeded Demo Tenants"));
  assert.ok(dataHtml.includes("Drain Transactional Outbox"));
  assert.ok(dataHtml.includes("No destructive reset endpoint is exposed over HTTP"));

  console.log("✔ Stage E Demo & Simulation unit tests PASSED (3 suites).");
}

run();
