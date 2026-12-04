import {
  createSharedStdinWriter,
  DEFAULT_STDIN_SAB_BYTES,
  supportsSharedArrayBuffer,
  type SharedStdinWriter,
} from '../sabStdin';
import type {
  BrowserBatchRequest,
  BrowserBatchResult,
  BrowserExecStatus,
  BrowserInteractiveCallbacks,
  BrowserInteractiveSession,
  BrowserLanguageRunner,
  VirtualFileEntry,
} from '../types';

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;

export function detectJavaMainClass(
  files: VirtualFileEntry[],
  preferredEntry?: string,
): string | null {
  const javaFiles = files.filter((f) => f.path.toLowerCase().endsWith('.java'));
  if (javaFiles.length === 0) return null;

  const toClassName = (file: VirtualFileEntry): string => {
    const slash = file.path.lastIndexOf('/');
    const base = (slash >= 0 ? file.path.slice(slash + 1) : file.path).replace(/\.java$/i, '');
    const pkgMatch = file.content.match(/^\s*package\s+([A-Za-z_][\w.]*)\s*;/m);
    return pkgMatch?.[1] ? `${pkgMatch[1]}.${base}` : base;
  };

  if (preferredEntry) {
    const exact = javaFiles.find(
      (f) => f.path.toLowerCase() === preferredEntry.toLowerCase(),
    );
    if (exact) return toClassName(exact);
  }

  const mainRegex =
    /\bpublic\s+static\s+void\s+main\s*\(\s*String\b|\bstatic\s+public\s+void\s+main\s*\(\s*String\b/;
  const withMain = javaFiles.find((f) => mainRegex.test(f.content));
  if (withMain) return toClassName(withMain);

  const namedMain = javaFiles.find((f) => /(^|\/)Main\.java$/i.test(f.path));
  if (namedMain) return toClassName(namedMain);

  return toClassName(javaFiles[0]!);
}

function getWorkerUrl(): string {
  const base = (import.meta.env.BASE_URL as string | undefined) || '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return new URL(`${normalized}workers/cheerpj.worker.js`, window.location.origin).toString();
}

export class JavaCheerpJRunner implements BrowserLanguageRunner {
  readonly language = 'java' as const;
  readonly runtimeName = 'CheerpJ 5.0 (OpenJDK 25 WebAssembly)';

  startInteractive(
    request: {
      files: VirtualFileEntry[];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ): BrowserInteractiveSession {
    const mainClass = detectJavaMainClass(request.files, request.entryFile);
    if (!mainClass) {
      callbacks.onStderr('No .java source files found in project.\n');
      callbacks.onExit({ status: 'error', exitCode: 1, durationMs: 0, truncated: false });
      return {
        writeStdin: () => undefined,
        closeStdin: () => undefined,
        stop: () => undefined,
      };
    }

    const worker = new Worker(getWorkerUrl(), { type: 'classic' });
    const sab = supportsSharedArrayBuffer()
      ? new SharedArrayBuffer(DEFAULT_STDIN_SAB_BYTES)
      : undefined;
    const stdinWriter: SharedStdinWriter | null = sab ? createSharedStdinWriter(sab) : null;

    let finished = false;
    let timeoutTimer: number | null = null;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxOutputBytes = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    const startedAt = performance.now();

    const finish = (
      status: BrowserExecStatus,
      exitCode: number | null,
      durationMs: number,
      truncated: boolean,
    ) => {
      if (finished) return;
      finished = true;
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
      worker.terminate();
      callbacks.onExit({ status, exitCode, durationMs, truncated });
    };

    const armRunTimeout = () => {
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
      timeoutTimer = window.setTimeout(() => {
        finish('timeout', null, Math.round(performance.now() - startedAt), false);
      }, timeoutMs);
    };

    worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
      if (finished) return;
      const msg = event.data;
      if (msg.type === 'status') {
        const status = msg.status as BrowserExecStatus;
        callbacks.onStatus(status, msg.message as string | undefined);
        if (status === 'running') {
          armRunTimeout();
        }
      } else if (msg.type === 'compile_error') {
        callbacks.onStderr(String(msg.output ?? 'Java compilation failed.\n'));
        finish('compilation_error', 1, Number(msg.durationMs ?? 0), false);
      } else if (msg.type === 'stdout') {
        callbacks.onStdout(String(msg.data ?? ''));
      } else if (msg.type === 'stderr') {
        callbacks.onStderr(String(msg.data ?? ''));
      } else if (msg.type === 'waiting_stdin') {
        callbacks.onWaitingForInput?.();
      } else if (msg.type === 'exit') {
        finish(
          msg.status as BrowserExecStatus,
          (msg.exitCode as number | null) ?? null,
          Number(msg.durationMs ?? 0),
          Boolean(msg.truncated),
        );
      }
    };

    worker.onerror = (err) => {
      callbacks.onStderr(`Java worker error: ${err.message}\n`);
      finish('error', 1, Math.round(performance.now() - startedAt), false);
    };

    if (!sab) {
      callbacks.onStderr(
        '[Notice] SharedArrayBuffer unavailable (crossOriginIsolated is false); interactive Java stdin requires COOP/COEP headers.\n',
      );
    }

    worker.postMessage({
      type: 'run',
      files: request.files,
      mainClass,
      maxOutputBytes,
      sab,
      bufferedStdin: '',
    });

    return {
      writeStdin: (line: string) => {
        stdinWriter?.pushInput(line);
      },
      closeStdin: () => {
        stdinWriter?.sendEof();
      },
      stop: () => {
        finish('stopped', null, Math.round(performance.now() - startedAt), false);
      },
    };
  }

  runBatch(request: BrowserBatchRequest): Promise<BrowserBatchResult> {
    const mainClass = detectJavaMainClass(request.files, request.entryFile);
    if (!mainClass) {
      return Promise.resolve({
        status: 'internal_error',
        stdout: '',
        stderr: 'No .java source files found in project.',
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        truncated: false,
      });
    }

    return new Promise((resolve) => {
      const worker = new Worker(getWorkerUrl(), { type: 'classic' });
      const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const maxOutputBytes = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
      let stdout = '';
      let stderr = '';
      let settled = false;
      const startedAt = performance.now();

      const done = (result: BrowserBatchResult) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        worker.terminate();
        resolve(result);
      };

      let timer = window.setTimeout(() => {
        done({
          status: 'timeout',
          stdout,
          stderr: stderr || 'Java runtime/compiler timed out.',
          compileOutput: '',
          exitCode: null,
          durationMs: Math.round(performance.now() - startedAt),
          truncated: false,
        });
      }, 90000);

      worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
        const msg = event.data;
        if (msg.type === 'status' && msg.status === 'running') {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            done({
              status: 'timeout',
              stdout,
              stderr: stderr || `Timed out after ${timeoutMs}ms`,
              compileOutput: '',
              exitCode: null,
              durationMs: timeoutMs,
              truncated: false,
            });
          }, timeoutMs);
        } else if (msg.type === 'compile_error') {
          const out = String(msg.output ?? 'Java compilation failed.');
          done({
            status: 'compilation_error',
            stdout: '',
            stderr: out,
            compileOutput: out,
            exitCode: 1,
            durationMs: Number(msg.durationMs ?? 0),
            truncated: false,
          });
        } else if (msg.type === 'stdout') {
          stdout += String(msg.data ?? '');
        } else if (msg.type === 'stderr') {
          stderr += String(msg.data ?? '');
        } else if (msg.type === 'exit') {
          const status = msg.status as BrowserBatchResult['status'];
          done({
            status:
              status === 'completed' ||
              status === 'runtime_error' ||
              status === 'output_limit_exceeded'
                ? status
                : 'internal_error',
            stdout,
            stderr,
            compileOutput: '',
            exitCode: (msg.exitCode as number | null) ?? null,
            durationMs: Number(msg.durationMs ?? 0),
            truncated: Boolean(msg.truncated),
          });
        }
      };

      worker.onerror = (err) => {
        done({
          status: 'internal_error',
          stdout,
          stderr: err.message,
          compileOutput: '',
          exitCode: 1,
          durationMs: Math.round(performance.now() - startedAt),
          truncated: false,
        });
      };

      worker.postMessage({
        type: 'run',
        files: request.files,
        mainClass,
        maxOutputBytes,
        bufferedStdin: request.stdin,
      });
    });
  }
}
