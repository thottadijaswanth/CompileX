# CompileX

**You code. Your environment. Your rules.**

**Live Demo:** [Open CompileX IDE](https://compilex.codeeditor.workers.dev/)

CompileX is a responsive, zero-backend, browser-based online IDE supporting **C**, **C++**, **Java**, and **Python**. It runs entirely client-side using **WebAssembly** and **Web Workers**, persists all projects locally in **IndexedDB**, and deploys at **₹0 recurring cost** as a static site on **Cloudflare Workers**.

## Features

- **₹0 Static Hosting & Zero Backend Required**: Runs completely inside the browser; deployable directly to **Cloudflare Pages** with no credit card, trials, or paid compute.
- **Zero Mandatory Login**: Create and manage multiple independent projects immediately.
- **Offline-Independent Persistence (IndexedDB + Dexie.js)**:
  - Structural edits (files, folders, renames, moves, tabs, test cases) save immediately.
  - Editor edits debounce at ~400 ms and mark `Saved` only after the IndexedDB transaction commits.
  - Full workspace restoration across browser refreshes, tab closures, and restarts.
- **Monaco Editor Workspace**:
  - Locally bundled Monaco Editor + workers.
  - Multi-tab editing, dirty indicators, automatic extension detection (`.c`, `.cpp`/`.cc`/`.cxx`, `.java`, `.py`) + manual language override, Dark/Light themes, Find & Replace, bracket matching, code folding, and in-project search.
- **Browser WebAssembly Runtimes (Dedicated Web Workers)**:
  - **Python**: Self-hosted **Pyodide** (MPL-2.0) running in a dedicated Web Worker with virtual `/workspace` MEMFS.
  - **C & C++**: **YoWASP Clang / Clang++** (`@yowasp/clang`, Apache-2.0/LLVM) compiling to `wasm32-wasi` and executed in a dedicated Web Worker via a custom `wasi_snapshot_preview1` host (`-fno-exceptions` for C++ WASI).
  - **Java**: **CheerpJ 5.0** (OpenJDK 25 WebAssembly) compiling via `com.sun.tools.javac.Main` and running in a dedicated Web Worker with `System.in`/`System.out`/`System.err` bridging (**Built with CheerpJ** — see Attribution below).
- **Interactive Run Mode**:
  - Unified Programiz-style console combining real-time `stdout`/`stderr` streaming with blocking interactive `stdin` (powered by `SharedArrayBuffer` + `Atomics.wait()` inside the Worker), supporting multiple input requests, Stop (`worker.terminate()`), timeouts, output size caps, and duration tracking.
- **Run All Mode (Custom Test Cases)**:
  - Separate Input and Output sections, isolated per-test-case execution, optional expected output (`Executed` when absent), normalized or strict comparison, individual `Run` and `Run All`, and aggregate counts.
- **Restricted Virtual Workspace Terminal (`xterm.js`)**:
  - No host shell access. Operates strictly on the active project's virtual workspace (`ls`, `dir`, `pwd`, `cd`, `mkdir`, `touch`, `cat`, `rm`, `clear`, `help`) and dispatches `python`, `gcc`/`clang`, `g++`/`clang++`, `javac`, and `java` to the browser WebAssembly runners.
- **Backup & Portability**:
  - Download individual source files, export single projects or all projects as `.zip`, and import `.zip` archives with path-traversal and size validation.
- **Responsive Desktop & Android Mobile UI**:
  - Dedicated mobile layout (`< 768px`) with slide-over Explorer/Search/Projects drawer, mobile quick-keys bar, and bottom navigation.

## Browser Security & Isolation Guarantees

- Submitted code is **never** executed via `eval()`, `new Function()`, or on the browser UI thread.
- All user programs run inside dedicated **Web Workers** (`worker.terminate()` on Stop or timeout) with output byte caps and virtual workspace filesystem confinement.
- **Distinction from Server Containers**: Browser WebAssembly + Web Workers isolate code inside the browser's per-origin process sandbox and an in-memory virtual filesystem, protecting the user's host OS without multi-tenant server exposure; however, browser execution runs on the user's own device resources rather than server-side Linux `cgroups`/`seccomp` containers, and C/C++ targets `wasm32-wasi`.

## Local Development

```powershell
cd frontend
npm install
npm run dev
```

Vite configures `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` in `vite.config.ts` so `SharedArrayBuffer` interactive `stdin` works locally at `http://localhost:5173`.

## Automated Verification

```powershell
cd frontend
npm run typecheck
npm test
npm run build
```

## Deployment (Cloudflare Pages)

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). `frontend/public/_headers` ships the COOP/COEP headers automatically into `frontend/dist/_headers`, and every file in `frontend/dist/` stays under Cloudflare Pages' 25 MiB per-file limit (`pyodide.asm.wasm` is 8.25 MB; `@yowasp/clang` and CheerpJ load from their respective public CDNs in production).

## Attribution & Licensing

- **Python**: Pyodide (MPL-2.0)
- **C / C++**: YoWASP Clang / LLVM (Apache-2.0 / ISC)
- **Java**: Built with [CheerpJ](https://cheerpj.com) (Leaning Technologies). CheerpJ's free Community Licence permits personal, educational, hobby, and non-commercial FOSS use when loaded from `cjrtnc.leaningtech.com` with visible attribution; commercial business/enterprise deployments require a commercial CheerpJ licence.
