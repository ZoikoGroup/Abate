// backend/tools/generate-openapi.ts
// Completion Plan Section 6 / G-13 / T-20:
// Materializes docs/openapi.json from backend/src/contracts/openapi.ts (single source of truth)
// and verifies that every /api/v2/* endpoint called by frontend/src/api/client.ts is documented,
// and that every documented path and method is actually mounted on the Express app.

import fs from "node:fs";
import path from "node:path";
import { openApiSpec } from "../src/contracts/openapi";
import { app } from "../src/index";

const REPO_ROOT = path.resolve(__dirname, "../..");
const OUT_PATH = path.join(REPO_ROOT, "docs/openapi.json");
const GENERATED_TS_PATH = path.join(REPO_ROOT, "frontend/src/api/openapi.generated.ts");
const CLIENT_PATH = path.join(REPO_ROOT, "frontend/src/api/client.ts");
const CHECK_ONLY = process.argv.includes("--check");

function renderGeneratedClientTypes(spec: any): string {
  const pathsObj: Record<string, Record<string, any>> = spec.paths || {};
  const sortedPaths = Object.keys(pathsObj).sort();
  const pathMethodLines = sortedPaths.map((p) => {
    const methods = Object.keys(pathsObj[p] || {})
      .filter((m) => ["get", "post", "put", "patch", "delete"].includes(m.toLowerCase()))
      .map((m) => `"${m.toUpperCase()}"`)
      .sort();
    return `  ${JSON.stringify(p)}: [${methods.join(", ")}] as const`;
  });

  return [
    "// AUTO-GENERATED from backend/src/contracts/openapi.ts via `npm --prefix backend run generate:openapi`.",
    "// Do not hand-edit; CI checks drift via `npm --prefix backend run generate:openapi -- --check`.",
    "",
    `export const OPENAPI_SPEC_VERSION = ${JSON.stringify(spec?.info?.version || "1.0.0")} as const;`,
    `export const OPENAPI_SERVER_BASE = ${JSON.stringify(spec?.servers?.[0]?.url || "/api/v2")} as const;`,
    "",
    "export const OPENAPI_PATHS = {",
    pathMethodLines.join(",\n"),
    "} as const;",
    "",
    "export type OpenApiPath = keyof typeof OPENAPI_PATHS;",
    "export type OpenApiMethod<P extends OpenApiPath = OpenApiPath> = (typeof OPENAPI_PATHS)[P][number];",
    ""
  ].join("\n");
}

function normalizeRouteTemplate(raw: string): string[] {
  const base = raw
    .replace(/^\/api\/v2/, "")
    .replace(/\?.*$/, "")
    .replace(/\$\{qs\}$/, "");
  if (base === "/connections/${connectionId}/${action}") {
    return ["pause", "resume", "suspend", "disconnect", "revoke"].map(
      (a) => `/connections/{id}/${a}`
    );
  }
  return [base.replace(/\$\{[^}]+\}/g, "{id}")];
}

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

// "METHOD /path/{}" for every route mounted on the Express app, with path parameters collapsed to {}
function mountedRoutes(): Set<string> {
  const mounted = new Set<string>();
  const stack: any[] = (app as any)._router?.stack || [];
  for (const layer of stack) {
    const route = layer.route;
    if (!route) continue;
    const routePaths: unknown[] = Array.isArray(route.path) ? route.path : [route.path];
    for (const p of routePaths) {
      if (typeof p !== "string") continue;
      const normalized = p.replace(/:[A-Za-z0-9_]+/g, "{}").replace(/\/$/, "");
      for (const method of Object.keys(route.methods || {})) {
        mounted.add(`${method.toUpperCase()} ${normalized}`);
      }
    }
  }
  return mounted;
}

// Spec paths are relative to the /api/v2 server base unless they already start with /api
function unmountedSpecOperations(spec: any): string[] {
  const mounted = mountedRoutes();
  const missing: string[] = [];
  for (const [specPath, ops] of Object.entries<Record<string, unknown>>(spec.paths || {})) {
    const full = (specPath.startsWith("/api") ? specPath : `/api/v2${specPath}`)
      .replace(/\{[^}]+\}/g, "{}")
      .replace(/\/$/, "");
    for (const method of Object.keys(ops || {})) {
      if (!HTTP_METHODS.includes(method.toLowerCase())) continue;
      if (!mounted.has(`${method.toUpperCase()} ${full}`)) {
        missing.push(`${method.toUpperCase()} ${specPath}`);
      }
    }
  }
  return missing;
}

function main() {
  console.log("\x1b[36m=== Abate OpenAPI Contract Export & Client Drift Check ===\x1b[0m\n");

  const specJson = JSON.stringify(openApiSpec, null, 2) + "\n";
  const specPaths = new Set(Object.keys((openApiSpec as any).paths || {}));

  // Verify every /api/v2/* call in frontend/src/api/client.ts matches an OpenAPI path
  const clientSrc = fs.readFileSync(CLIENT_PATH, "utf-8");
  const matches = clientSrc.match(/["'`]\/api\/v2\/[^"'`]+["'`]/g) || [];
  const missingFromSpec: string[] = [];

  for (const m of matches) {
    const raw = m.slice(1, -1);
    if (raw === "/api/v2/contracts/openapi.json") continue;
    for (const norm of normalizeRouteTemplate(raw)) {
      const wildcardRegex = new RegExp(
        "^" +
        norm
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\\\{id\\\}/g, "\\{[^}]+\\}") +
        "$"
      );
      const matched = Array.from(specPaths).some((p) => wildcardRegex.test(p));
      if (!matched) {
        missingFromSpec.push(`${raw} (normalized: ${norm})`);
      }
    }
  }

  if (missingFromSpec.length > 0) {
    console.error("  \x1b[31m✖\x1b[0m Frontend client paths missing from openapi.ts:");
    for (const item of new Set(missingFromSpec)) {
      console.error(`    - ${item}`);
    }
    process.exit(1);
  }
  console.log(`  \x1b[32m✔\x1b[0m Frontend client.ts routes (${matches.length} call sites) match ${specPaths.size} OpenAPI paths.`);

  // A documented operation the server does not mount answers 404 to any client that trusts the spec
  const unmounted = unmountedSpecOperations(openApiSpec);
  if (unmounted.length > 0) {
    console.error("  \x1b[31m✖\x1b[0m OpenAPI operations with no matching Express route:");
    for (const item of unmounted) {
      console.error(`    - ${item}`);
    }
    process.exit(1);
  }
  console.log("  \x1b[32m✔\x1b[0m Every OpenAPI operation is mounted on the Express app.");

  const generatedTs = renderGeneratedClientTypes(openApiSpec);

  if (CHECK_ONLY) {
    if (!fs.existsSync(OUT_PATH)) {
      console.error("  \x1b[31m✖\x1b[0m docs/openapi.json is missing. Run: npm --prefix backend run generate:openapi");
      process.exit(1);
    }
    const existing = fs.readFileSync(OUT_PATH, "utf-8");
    if (existing !== specJson) {
      console.error("  \x1b[31m✖\x1b[0m docs/openapi.json is out of date. Run: npm --prefix backend run generate:openapi");
      process.exit(1);
    }
    if (!fs.existsSync(GENERATED_TS_PATH) || fs.readFileSync(GENERATED_TS_PATH, "utf-8") !== generatedTs) {
      console.error("  \x1b[31m✖\x1b[0m frontend/src/api/openapi.generated.ts is out of date. Run: npm --prefix backend run generate:openapi");
      process.exit(1);
    }
    console.log("  \x1b[32m✔\x1b[0m docs/openapi.json and frontend/src/api/openapi.generated.ts are in sync.\n");
    return;
  }

  fs.writeFileSync(OUT_PATH, specJson, "utf-8");
  fs.writeFileSync(GENERATED_TS_PATH, generatedTs, "utf-8");
  console.log(`  \x1b[32m✔\x1b[0m Wrote ${path.relative(REPO_ROOT, OUT_PATH)} and ${path.relative(REPO_ROOT, GENERATED_TS_PATH)} (${specPaths.size} paths).\n`);
}

main();
