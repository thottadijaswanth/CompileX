# CompileX — Cloudflare Deployment Guide

CompileX deploys as a **100% static web application** on **Cloudflare** (supporting both **Cloudflare Workers with Static Assets** and **Cloudflare Pages**) at **₹0 recurring cost** with no backend servers, no paid APIs, and no credit card required.

## 1. Cross-Origin Isolation Headers (`_headers`)

Interactive `stdin` (`input()`, `scanf()`, `std::cin`, `Scanner(System.in)`) inside Python, C/C++, and Java Web Workers relies on `SharedArrayBuffer` + `Atomics.wait()`. `frontend/public/_headers` (copied into `frontend/dist/_headers` during `npm run build`) configures:

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
```

## 2. Cloudflare Workers (Static Assets — Git Integration)

`wrangler.jsonc` at the repository root configures Cloudflare Workers Static Assets automatically:

- **Build command** (in `wrangler.jsonc` `build.command` & root `package.json`): `npm --prefix frontend ci && npm --prefix frontend run build`
- **Deploy command**: `npx wrangler deploy`
- **Assets directory**: `frontend/dist`
- **SPA routing**: `"not_found_handling": "single-page-application"`

## 3. Cloudflare Pages (Alternative Static Hosting)

- **Framework preset**: Vite
- **Production branch**: `main`
- **Root directory**: `frontend`
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Cloudflare 25 MiB per-file asset check**: Largest asset in `frontend/dist/` is `pyodide.asm.wasm` (`8.25 MB`).

## 4. Local Development & Testing

```powershell
cd frontend
npm install
npm run dev
```

Vite configures matching `COOP` / `COEP` headers in `vite.config.ts` so `crossOriginIsolated === true` locally.
