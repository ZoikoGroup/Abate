# Zoiko Abate — Frontend

React 19 + TypeScript + Vite single-page app for Zoiko Abate. It talks to the Express backend only through
relative `/api/...` calls, which Vite proxies to `http://127.0.0.1:5000` in development and Nginx proxies to
`http://backend:5000` in the container.

For the screen-by-screen walkthrough, see [FRONTEND_GUIDE.md](../FRONTEND_GUIDE.md).

## Run

`npm run dev` in `frontend/` starts the backend for you if nothing answers on the API target (set
`VITE_DISABLE_AUTO_BACKEND=1` to turn that off). From the repo root, `npm run dev` starts both and waits for the
backend's health check first. Backend setup is in [BACKEND_GUIDE.md](../BACKEND_GUIDE.md).

```bash
npm --prefix frontend ci
npm --prefix frontend run dev       # http://127.0.0.1:5173
```

## Check

```bash
npm --prefix frontend run lint      # oxlint
npm --prefix frontend test          # component unit tests in frontend/tests/ (needs backend/node_modules for tsx)
npm --prefix frontend run build     # tsc -b && vite build
```

Browser end-to-end and accessibility tests live in the repo-level `tests/` folder:

```bash
npm --prefix tests install
npm --prefix tests exec -- playwright install chromium
npm --prefix tests run test:e2e
```

## Configuration

The app reads no `import.meta.env` variables and holds no secrets. `vite.config.ts` reads these from the shell:

- `VITE_API_TARGET`: where `/api` is proxied (default `http://127.0.0.1:5000`)
- `VITE_DISABLE_AUTO_BACKEND`: set to `1` to stop the dev server from starting the backend (always off in `CI`)
- `VITE_PORT`: the frontend port used to build the backend's `CLIENT_URL` when it is auto-started (default `5173`)
