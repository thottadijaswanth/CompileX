# CompileX Isolated Execution Architecture

CompileX separates **execution orchestration** (`backend/`) from **execution isolation** (`execution/`) behind two modular interfaces:

- **`InteractiveRunner`**: Bidirectional streaming execution for normal **Run** mode (`stdin` ↔ `stdout`/`stderr`, multiple input prompts, stop execution).
- **`BatchRunner`**: Independent non-interactive test execution for **Run All** mode (optional expected output comparison).

## Supported Languages & Toolchains

| Language | Compiler / Runtime | Standard Flags | Multi-File Behaviour |
|---|---|---|---|
| **C** | `gcc` (MSYS2 UCRT64 on Windows / GCC on Linux) | `-std=c17 -Wall -Wextra -I.` | Compiles all `.c` files in the project workspace |
| **C++** | `g++` (MSYS2 UCRT64 on Windows / G++ on Linux) | `-std=c++20 -Wall -Wextra -I.` | Compiles all `.cpp`, `.cc`, `.cxx` files in the workspace |
| **Java** | `javac` & `java` (JDK 22) | `-encoding UTF-8`, `-Xmx256m` | Compiles all `.java` files; detects entry class containing `main(String[] args)` |
| **Python** | `python` (Python 3.12+) | `-u` (unbuffered stdio), `PYTHONDONTWRITEBYTECODE=1` | Runs `main.py` (or specified `entryFile`) with workspace on `PYTHONPATH` |

## Security Boundaries: Local Dev vs. Public Cloud

1. **Local Windows Development (`local-dev-sandbox`)**:
   - **Development testing only — NEVER expose publicly.**
   - Backend binds strictly to `127.0.0.1` in local dev mode.
   - Executes each run inside a fresh temporary directory with stripped environment variables (`PATH` restricted to compiler/runtime directories, `TEMP`/`TMP` scoped to the run directory), strict execution timeout, output byte limits, full process-tree termination (`taskkill /T /F`), and immediate cleanup.
2. **Public Cloud Deployment (Oracle Cloud Always Free — 2 OCPUs / 12 GB RAM)**:
   - Public execution **must** use genuine OS/container sandbox isolation (`--network=none`, read-only root filesystem with size-limited tmpfs, non-root user, `--cpus`, `--memory`, `--pids-limit`, seccomp/no-new-privileges, or `isolate`/Linux namespaces + cgroups) — never merely temporary directories or command allowlists.
   - `BatchRunner` also supports a pluggable `Judge0BatchRunner` adapter on verified `amd64` hosts or verified ARM64 builds.
