import { spawn, execSync, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:5000'

function autoStartBackendPlugin() {
  return {
    name: 'abate-auto-start-backend',
    async configureServer(server: { httpServer?: { once: (ev: string, fn: () => void) => void } | null }) {
      if (process.env.CI || process.env.VITE_DISABLE_AUTO_BACKEND === '1') return

      // Check if backend is already reachable on API_TARGET
      try {
        const res = await fetch(`${API_TARGET}/api/health`)
        if (res.ok) return
      } catch {
        // Not running yet — auto-start local Express backend
      }

      const targetUrl = new URL(API_TARGET)
      const backendPort = targetUrl.port || '5000'
      const frontendPort = String(process.env.VITE_PORT || 5173)
      const backendDir = path.resolve(__dirname, '../backend')
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'

      console.log(`[Abate] Backend not detected on ${API_TARGET} — auto-starting Express backend...`)
      const child: ChildProcess = spawn(npmCmd, ['run', 'serve'], {
        cwd: backendDir,
        shell: process.platform === 'win32',
        stdio: 'inherit',
        env: {
          ...process.env,
          PORT: backendPort,
          CLIENT_URL: process.env.CLIENT_URL || `http://localhost:${frontendPort}`
        }
      })

      const cleanup = () => {
        if (!child.pid) return
        try {
          if (process.platform === 'win32') {
            execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' })
          } else {
            child.kill('SIGTERM')
          }
        } catch {
          // already exited
        }
      }

      server.httpServer?.once('close', cleanup)
      process.once('exit', cleanup)

      // Wait briefly (up to 15s) so the very first browser request hits a warm backend
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        try {
          const r = await fetch(`${API_TARGET}/api/health`)
          if (r.ok) {
            console.log(`[Abate] Backend connected automatically at ${API_TARGET}/api/health`)
            return
          }
        } catch {
          // booting
        }
        await new Promise((r) => setTimeout(r, 350))
      }
    }
  }
}

function resolveCommitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'dev'
  } catch {
    return 'dev'
  }
}

// https://vite.dev/config/
// All /api/* requests proxy directly to the live Express backend (no static API mocks).
export default defineConfig({
  define: {
    __APP_COMMIT_SHA__: JSON.stringify(process.env.VITE_COMMIT_SHA || resolveCommitSha()),
  },
  plugins: [react(), autoStartBackendPlugin()],
  server: {
    port: Number(process.env.VITE_PORT || 5173),
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        secure: false,
      }
    }
  }
})
