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
} from '../types';

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
const JSDELIVR_CLANG_URL =
  'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13/gen/bundle.js';

export function getClangModuleUrl(): string {
  const override = import.meta.env.VITE_CLANG_BUNDLE_URL as string | undefined;
  if (override) return override;
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    return new URL('/node_modules/@yowasp/clang/gen/bundle.js', window.location.origin).toString();
  }
  return JSDELIVR_CLANG_URL;
}

export class ClangBrowserRunner implements BrowserLanguageRunner {
  readonly language: 'c' | 'cpp';
  readonly runtimeName: string;

  constructor(language: 'c' | 'cpp') {
    this.language = language;
    this.runtimeName =
      language === 'c' ? 'YoWASP Clang + WASI (C)' : 'YoWASP Clang++ + WASI (C++)';
  }

  startInteractive(
    request: {
      files: BrowserBatchRequest['files'];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ): BrowserInteractiveSession {
    const worker = new Worker(new URL('../workers/clang.worker.ts', import.meta.url), {
      type: 'module',
    });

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
        const out = String(msg.output ?? 'Compilation failed.\n');
        callbacks.onStderr(out);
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
      callbacks.onStderr(`Worker error: ${err.message}\n`);
      finish('error', 1, Math.round(performance.now() - startedAt), false);
    };

    if (!sab) {
      callbacks.onStderr(
        '[Notice] SharedArrayBuffer unavailable (crossOriginIsolated is false); interactive stdin requires COOP/COEP headers.\n',
      );
    }

    worker.postMessage({
      type: 'run',
      language: this.language,
      clangModuleUrl: getClangModuleUrl(),
      files: request.files,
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
    return new Promise((resolve) => {
      const worker = new Worker(new URL('../workers/clang.worker.ts', import.meta.url), {
        type: 'module',
      });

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

      // Generous compile budget (first download + clang compile), tight run budget once status === 'running'
      let timer = window.setTimeout(() => {
        done({
          status: 'timeout',
          stdout,
          stderr: stderr || 'Compiler timed out.',
          compileOutput: '',
          exitCode: null,
          durationMs: Math.round(performance.now() - startedAt),
          truncated: false,
        });
      }, 60000);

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
          const out = String(msg.output ?? 'Compilation failed.');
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
        language: this.language,
        clangModuleUrl: getClangModuleUrl(),
        files: request.files,
        maxOutputBytes,
        bufferedStdin: request.stdin,
      });
    });
  }
}
