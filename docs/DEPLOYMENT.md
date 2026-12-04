# CompileX — Cloudflare Pages Zero-Cost Deployment Guide

CompileX deploys as a **100% static web application** on **Cloudflare Pages** at **₹0 recurring cost** with no backend servers, no paid APIs, and no credit card required.

## 1. Cross-Origin Isolation Headers (`_headers`)

Interactive `stdin` (`input()`, `scanf()`, `std::cin`) inside Python and C/C++ Web Workers relies on `SharedArrayBuffer` + `Atomics.wait()`. Cloudflare Pages enables this via `frontend/public/_headers` (copied into `frontend/dist/_headers` during `npm run build`):

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
```

> **Why `credentialless` (with `require-corp` fallback notes)?** `Cross-Origin-Embedder-Policy: credentialless` enables `SharedArrayBuffer` in Chromium/Firefox while allowing CORS/public CDN resources (such as jsDelivr/Pyodide or CheerpJ CDN assets) to load cleanly without requiring every upstream asset to send `Cross-Origin-Resource-Policy: cross-origin`.

## 2. Cloudflare Pages Build Settings

- **Framework preset**: Vite
- **Root directory**: `frontend`
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Cloudflare Pages 25 MiB per-file asset check**: Verify no individual file in `frontend/dist/` exceeds 25 MiB (large WASM runtime assets beyond 25 MiB are served from public open-source CDNs or split cleanly).

## 3. Local Development & Testing

```powershell
cd frontend
npm install
npm run dev
```

Vite's dev/preview server configures matching `COOP` / `COEP` headers in `vite.config.ts` so `crossOriginIsolated === true` locally too.
