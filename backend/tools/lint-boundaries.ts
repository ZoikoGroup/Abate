// backend/tools/lint-boundaries.ts
// Static Module-Boundary & Constitutional Import Linter (Playbook Phase 0 Step 6, Phase 1 §6, Phase 5 §7, Phase 7 §2).
// Fails CI if any prohibited cross-domain import or session-wide tenant GUC is introduced.

import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "../..");

interface Violation {
  rule: string;
  file: string;
  line: number;
  detail: string;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractImports(content: string): Array<{ specifier: string; line: number }> {
  const results: Array<{ specifier: string; line: number }> = [];
  const lines = content.split(/\r?\n/);
  const re = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)/g;
  for (let i = 0; i < lines.length; i++) {
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(lines[i])) !== null) {
      const spec = m[1] || m[2];
      if (spec) results.push({ specifier: spec, line: i + 1 });
    }
  }
  return results;
}

function rel(filePath: string): string {
  return path.relative(REPO_ROOT, filePath).replace(/\\/g, "/");
}

function main(): void {
  const violations: Violation[] = [];
  const backendFiles = walkTsFiles(path.join(REPO_ROOT, "backend/src"));
  const frontendFiles = walkTsFiles(path.join(REPO_ROOT, "frontend/src"));

  for (const file of backendFiles) {
    const r = rel(file);
    const content = fs.readFileSync(file, "utf8");
    const imports = extractImports(content);

    // Rule 1 (Phase 1 §6): Never use session-wide SET app.tenant_id
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/\bSET\s+(?!LOCAL\b)app\.tenant_id\b/i.test(lines[i])) {
        violations.push({
          rule: "no-session-wide-tenant-guc",
          file: r,
          line: i + 1,
          detail: "Session-wide SET app.tenant_id is forbidden; use transaction-local set_config('app.tenant_id', $1, true)."
        });
      }
    }

    // Rule 2 (Phase 0 Step 6 & Phase 6 Step 3): AI runtime must never import protected measurement internals
    if (r.startsWith("backend/src/domains/ai/")) {
      for (const imp of imports) {
        if (imp.specifier.includes("domains/measure") || imp.specifier.includes("../measure")) {
          violations.push({
            rule: "ai-never-touches-protected",
            file: r,
            line: imp.line,
            detail: `AI domain cannot import protected measurement module '${imp.specifier}'.`
          });
        }
      }
      if (/\bwithProtectedCompute\b/.test(content)) {
        violations.push({
          rule: "ai-never-touches-protected",
          file: r,
          line: 1,
          detail: "AI domain cannot use withProtectedCompute."
        });
      }
    }

    // Rule 3 (Phase 7 Step 2): Performance domain (Plane B) must never import assurance write modules (Plane A)
    if (r.startsWith("backend/src/domains/performance/")) {
      for (const imp of imports) {
        if (imp.specifier.includes("domains/control") || imp.specifier.includes("../control")) {
          violations.push({
            rule: "performance-cannot-import-assurance-writes",
            file: r,
            line: imp.line,
            detail: `Plane-B performance domain cannot import Plane-A assurance module '${imp.specifier}'.`
          });
        }
      }
    }

    // Rule 4 (Phase 3 Step 4): Employer HTTP route handlers must never invoke protected compute pool directly
    if (r.startsWith("backend/src/routes/")) {
      if (/\bwithProtectedCompute\b/.test(content)) {
        violations.push({
          rule: "routes-never-use-protected-compute",
          file: r,
          line: 1,
          detail: "HTTP route handlers must not call withProtectedCompute directly."
        });
      }
    }
  }

  // Rule 5 (Phase 0 Step 6): Frontend must never import backend source or pg
  for (const file of frontendFiles) {
    const r = rel(file);
    const content = fs.readFileSync(file, "utf8");
    for (const imp of extractImports(content)) {
      if (imp.specifier === "pg" || imp.specifier.includes("backend/src")) {
        violations.push({
          rule: "frontend-never-imports-backend-db",
          file: r,
          line: imp.line,
          detail: `Frontend cannot import '${imp.specifier}'.`
        });
      }
    }
  }

  // Rule 6 (Phase 5 Step 7): Standalone evidence verifier must not import application database code
  const verifierPath = path.join(REPO_ROOT, "backend/tools/verify-evidence.ts");
  if (fs.existsSync(verifierPath)) {
    const content = fs.readFileSync(verifierPath, "utf8");
    for (const imp of extractImports(content)) {
      if (imp.specifier === "pg" || imp.specifier.includes("with-tenant") || imp.specifier.includes("platform/db")) {
        violations.push({
          rule: "verify-evidence-standalone",
          file: "backend/tools/verify-evidence.ts",
          line: imp.line,
          detail: `Independent evidence verifier must not import database code '${imp.specifier}'.`
        });
      }
    }
  }

  console.log("=== Abate Static Module-Boundary Lint (Phase 0 / Phase 6 / Phase 7) ===");
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`  ✖ [${v.rule}] ${v.file}:${v.line} — ${v.detail}`);
    }
    console.error(`\nFAILED: ${violations.length} boundary violation(s) detected.`);
    process.exit(1);
  }
  console.log(`  ✔ Scanned ${backendFiles.length + frontendFiles.length + 1} files with 0 boundary violations.`);
}

main();
