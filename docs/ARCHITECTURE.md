# CompileX Architecture — Zero-Cost Browser Execution

## 1. System Overview & Zero-Cost Hosting

CompileX is a responsive, multi-language browser-based IDE supporting **C, C++, Java, and Python** designed to operate at **₹0 recurring hosting cost** with zero backend server, zero credit card, and zero expiring trial dependencies:

- **Public Static Hosting**: **Cloudflare Pages** (`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: credentialless` / `require-corp` via `_headers` to enable `SharedArrayBuffer` for interactive `stdin` inside Web Workers).
- **Offline-Independent Persistence**: **IndexedDB via Dexie.js** (client-side local storage; no login, external database, or cloud storage required).
- **Zero-Backend Execution Engine**: All code compilation and execution runs inside **dedicated Web Workers** using **WebAssembly**, keeping the main UI thread responsive and allowing immediate termination (`worker.terminate()`) on timeout or Stop.

```text
+-------------------------------------------------------------------+
|         Browser Main Thread (React + Vite + Monaco + Dexie)       |
|                                                                   |
|  - IndexedDB Persistence (Dexie.js) & ZIP Backup (JSZip)          |
|  - Unified Interactive Console, Test Cases UI, Virtual Terminal   |
+----------------+---------------------------------+----------------+
                 | postMessage + SharedArrayBuffer |
                 | (Atomics.wait / Atomics.notify) |
                 v                                 v
+-----------------------------------+  +----------------------------+
|  Dedicated Execution Web Workers  |  |  Common BrowserRunner API  |
|  - PythonWorker (Pyodide WASM)    |  |  - InteractiveRunner       |
|  - CWasmWorker (YoWASP Clang +    |  |  - BatchRunner             |
|    WASI host + Atomics stdin)     |  |  - Terminates Worker on    |
|  - JavaRunner (Evaluated runtime) |  |    Stop / Timeout / Limit  |
+-----------------------------------+  +----------------------------+
```

## 2. Browser Security & Isolation Guarantees

1. **No `eval()` or Main-Thread Execution**:
   - Submitted user programs never run via `eval()`, `new Function()`, or on the browser UI thread.
   - Execution occurs inside isolated **Web Workers** running WebAssembly (`Pyodide`, `YoWASP Clang` + `WASI`, etc.).
2. **Resource Controls**:
   - **Timeouts & Stop**: Main thread enforces hard per-run timeouts and terminates the dedicated Worker immediately (`worker.terminate()`) on Stop or Time Limit Exceeded.
   - **Output Size Cap**: `stdout`/`stderr` chunks are capped (e.g., 256 KB) and execution is terminated if exceeded.
   - **Concurrency Cap**: Test-case batch execution runs sequentially or with bounded worker concurrency to protect browser memory on desktop and Android devices.
   - **Virtual Filesystem Confinement**: Runtimes mount only an in-memory virtual project workspace (`/workspace`) populated from the active project's files—never the user's host disk.
3. **Browser Sandbox vs. Server Container Sandbox (Important Distinction)**:
   - Browser WebAssembly + Web Workers isolate code inside the browser's per-origin process sandbox and an in-memory virtual filesystem, protecting the user's OS and preventing any shared multi-tenant server compromise.
   - However, browser execution has different guarantees than a server-side Linux container (`cgroups` / `seccomp` / `isolate`):
     - Browser runtimes run on the user's own device CPU/RAM and share the browser origin's memory/network policy (`fetch` / browser APIs outside WASI are disabled inside Wasm/WASI, and Pyodide/Wasm runs in Worker scope with virtual FS only).
     - Exact native POSIX/Linux syscalls (such as `fork()`, raw sockets, or 64-bit pointer sizes in `wasm32-wasi`) are unavailable or behave as `wasm32` targets.

## 3. Language Runtime Architecture (Common Pluggable Interface)

Each language implements a common `BrowserLanguageRunner` interface (`runInteractive(...)` + `runBatch(...)`) so runtimes can be tested and replaced independently:

- **Python**: **Pyodide** (MPL-2.0) in a dedicated Web Worker with virtual `/workspace` filesystem and `SharedArrayBuffer` + `Atomics.wait()` synchronous `stdin` support (falling back cleanly to buffered/pre-fed input when `crossOriginIsolated` is unavailable in batch mode).
- **C & C++**: **YoWASP Clang (`@yowasp/clang`, ISC/LLVM)** compiling C (`clang`) and C++ (`clang++` with `libc++`) to `wasm32-wasi`, executed in a dedicated Web Worker by a custom `wasi_snapshot_preview1` host supporting streaming `fd_write` (`stdout`/`stderr`) and blocking interactive `fd_read` (`stdin`) via `SharedArrayBuffer` + `Atomics.wait()`.
- **Java**: Evaluated **CheerpJ** (Leaning Technologies proprietary runtime; free Community Licence requires loading from `cjrtnc.leaningtech.com` and displaying `"Built with CheerpJ"` attribution for non-commercial/educational/OSS use). Adopted only after verifying in-browser `javac` (`com.sun.tools.javac.Main`) compilation, execution, and interactive `System.in` handling.
