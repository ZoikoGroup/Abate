#!/usr/bin/env node
// scripts/start-abate.mjs
// Single-command local startup:
// 1. Starts the Express backend on PORT (default 5000)
// 2. Waits until GET /api/health returns 200 OK
// 3. Starts the Vite frontend on VITE_PORT (default 5173) automatically proxying /api -> backend
// 4. Shuts down both cleanly on SIGINT/SIGTERM

import { spawn } from "node:child_process";

const BACKEND_PORT = process.env.PORT || "5000";
const FRONTEND_PORT = process.env.VITE_PORT || "5173";
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`;
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

let backendProc = null;
let frontendProc = null;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (frontendProc && !frontendProc.killed) frontendProc.kill();
  if (backendProc && !backendProc.killed) backendProc.kill();
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function waitForHealth(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // Backend still booting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main() {
  console.log(`[Abate] Starting backend on ${BACKEND_URL}...`);
  backendProc = spawn(npmCmd, ["--prefix", "backend", "run", "serve"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      PORT: BACKEND_PORT,
      CLIENT_URL: process.env.CLIENT_URL || FRONTEND_URL
    }
  });

  backendProc.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[Abate] Backend exited unexpectedly (code=${code}).`);
      shutdown(code || 1);
    }
  });

  const healthy = await waitForHealth(BACKEND_URL);
  if (!healthy) {
    console.error(`[Abate] Backend failed to answer ${BACKEND_URL}/api/health within 45s.`);
    shutdown(1);
    return;
  }
  console.log(`[Abate] Backend healthy at ${BACKEND_URL}/api/health.`);
  console.log(`[Abate] Starting frontend on ${FRONTEND_URL} (auto-proxied to ${BACKEND_URL})...`);

  frontendProc = spawn(
    npmCmd,
    ["--prefix", "frontend", "run", "dev", "--", "--host", "127.0.0.1", "--port", FRONTEND_PORT, "--strictPort"],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: {
        ...process.env,
        VITE_API_TARGET: BACKEND_URL,
        VITE_PORT: FRONTEND_PORT
      }
    }
  );

  frontendProc.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[Abate] Frontend exited (code=${code}).`);
      shutdown(code || 0);
    }
  });
}

main().catch((err) => {
  console.error("[Abate] Startup failed:", err);
  shutdown(1);
});
