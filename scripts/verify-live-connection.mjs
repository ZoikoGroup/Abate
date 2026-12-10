#!/usr/bin/env node
// scripts/verify-live-connection.mjs
// Starts live Express backend + Vite frontend in one process, runs end-to-end smoke checks
// through the frontend Vite proxy (same-origin /api/*), and tears both down cleanly.

import { spawn, execSync } from "node:child_process";

const BACKEND_PORT = process.env.VERIFY_BACKEND_PORT || "5056";
const FRONTEND_PORT = process.env.VERIFY_FRONTEND_PORT || "5174";
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`;
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

async function waitForOk(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function killTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // already exited
  }
}

async function main() {
  const be = spawn(npmCmd, ["--prefix", "backend", "run", "serve"], {
    env: {
      ...process.env,
      PORT: BACKEND_PORT,
      APP_ENV: "test",
      CLIENT_URL: FRONTEND_URL
    },
    shell: process.platform === "win32",
    stdio: "ignore"
  });

  const fe = spawn(
    npmCmd,
    ["--prefix", "frontend", "run", "dev", "--", "--host", "127.0.0.1", "--port", FRONTEND_PORT, "--strictPort"],
    {
      env: {
        ...process.env,
        VITE_API_TARGET: BACKEND_URL,
        VITE_PORT: FRONTEND_PORT
      },
      shell: process.platform === "win32",
      stdio: "ignore"
    }
  );

  try {
    const beOk = await waitForOk(`${BACKEND_URL}/api/health`);
    if (!beOk) throw new Error(`Backend did not respond healthy at ${BACKEND_URL}/api/health`);
    const feOk = await waitForOk(`${FRONTEND_URL}/api/health`);
    if (!feOk) throw new Error(`Frontend proxy did not forward ${FRONTEND_URL}/api/health -> ${BACKEND_URL}`);
    console.log(`✔ Live backend (${BACKEND_URL}) and frontend Vite proxy (${FRONTEND_URL} -> ${BACKEND_URL}) healthy (200 OK)`);

    const dossierRes = await fetch(`${FRONTEND_URL}/api/v2/release/dossier`);
    if (!dossierRes.ok) throw new Error(`GET /api/v2/release/dossier via proxy failed: ${dossierRes.status}`);
    console.log(`✔ GET /api/v2/release/dossier via frontend proxy reached live Express backend (${dossierRes.status} OK)`);

    const smoke = spawn(npmCmd, ["--prefix", "backend", "run", "smoke"], {
      env: { ...process.env, BASE_URL: FRONTEND_URL },
      shell: process.platform === "win32",
      stdio: "inherit"
    });
    const code = await new Promise((resolve) => smoke.on("exit", resolve));
    if (code !== 0) {
      throw new Error(`Smoke suite through frontend proxy exited with code ${code}`);
    }
    console.log(`\n[SUCCESS] Full automatic frontend <-> backend live connection verified on ${FRONTEND_URL} -> ${BACKEND_URL}.`);
  } finally {
    killTree(fe);
    killTree(be);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("[VERIFY CONNECTION FAILED]", err);
  process.exit(1);
});
