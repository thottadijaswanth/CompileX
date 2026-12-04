import { generateExecutionId } from '../executionContext';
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
import { selectEntryFileForLanguage } from '../workers/workerHelpers';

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
      executionId?: string;
      projectId?: string;
      files: BrowserBatchRequest['files'];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ): BrowserInteractiveSession {
    const executionId = request.executionId ?? generateExecutionId(this.language);
    const projectId = request.projectId ?? 'default';

    const resolvedEntry = request.entryFile
      ? request.files.find(
          (f) =>
            f.path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase() ===
            request.entryFile!.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase(),
        )?.path
      : selectEntryFileForLanguage(request.files, this.language);

    if (!resolvedEntry) {
      const msg = request.entryFile
        ? `Source file not found: ${request.entryFile}\n`
        : `No ${this.language.toUpperCase()} source files found.\n`;
      callbacks.onStderr(executionId, msg);
      callbacks.onExit({
        executionId,
        status: 'error',
        exitCode: 1,
        durationMs: 0,
        truncated: false,
      });
      return {
        executionId,
        projectId,
        entryFile: request.entryFile,
        writeStdin: () => undefined,
        closeStdin: () => undefined,
        stop: () => undefined,
      };
    }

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
      callbacks.onExit({ executionId, status, exitCode, durationMs, truncated });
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
      if (msg.executionId !== executionId) return;

      if (msg.type === 'status') {
        const status = msg.status as BrowserExecStatus;
        callbacks.onStatus(executionId, status, msg.message as string | undefined);
        if (status === 'running') {
          armRunTimeout();
        }
      } else if (msg.type === 'compile_error') {
        const out = String(msg.output ?? 'Compilation failed.\n');
        callbacks.onStderr(executionId, out);
        finish('compilation_error', 1, Number(msg.durationMs ?? 0), false);
      } else if (msg.type === 'stdout') {
        callbacks.onStdout(executionId, String(msg.data ?? ''));
      } else if (msg.type === 'stderr') {
        callbacks.onStderr(executionId, String(msg.data ?? ''));
      } else if (msg.type === 'waiting_stdin') {
        callbacks.onWaitingForInput?.(executionId);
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
      if (finished) return;
      callbacks.onStderr(executionId, `Worker error: ${err.message}\n`);
      finish('error', 1, Math.round(performance.now() - startedAt), false);
    };

    if (!sab) {
      callbacks.onStderr(
        executionId,
        '[Notice] SharedArrayBuffer unavailable (crossOriginIsolated is false); interactive stdin requires COOP/COEP headers.\n',
      );
    }

    worker.postMessage({
      type: 'run',
      executionId,
      language: this.language,
      clangModuleUrl: getClangModuleUrl(),
      files: request.files,
      entryFile: resolvedEntry,
      maxOutputBytes,
      sab,
      bufferedStdin: '',
    });

    return {
      executionId,
      projectId,
      entryFile: resolvedEntry,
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
    const executionId = request.executionId ?? generateExecutionId(`${this.language}_batch`);

    const resolvedEntry = request.entryFile
      ? request.files.find(
          (f) =>
            f.path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase() ===
            request.entryFile!.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase(),
        )?.path
      : selectEntryFileForLanguage(request.files, this.language);

    if (!resolvedEntry) {
      const msg = request.entryFile
        ? `Source file not found: ${request.entryFile}`
        : `No ${this.language.toUpperCase()} source files found.`;
      return Promise.resolve({
        executionId,
        status: 'internal_error',
        stdout: '',
        stderr: msg,
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        truncated: false,
      });
    }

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

      let timer = window.setTimeout(() => {
        done({
          executionId,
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
        if (settled) return;
        const msg = event.data;
        if (msg.executionId !== executionId) return;

        if (msg.type === 'status' && msg.status === 'running') {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            done({
              executionId,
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
            executionId,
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
            executionId,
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
          executionId,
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
        executionId,
        language: this.language,
        clangModuleUrl: getClangModuleUrl(),
        files: request.files,
        entryFile: resolvedEntry,
        compileOnly: Boolean(request.compileOnly),
        maxOutputBytes,
        bufferedStdin: request.stdin,
      });
    });
  }
}
