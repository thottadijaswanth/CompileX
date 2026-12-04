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
  VirtualFileEntry,
} from '../types';

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;

const MAIN_METHOD_REGEX =
  /\bpublic\s+static\s+void\s+main\s*\(\s*String\b|\bstatic\s+public\s+void\s+main\s*\(\s*String\b/;

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function stripJavaCommentsAndStrings(source: string): string {
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match) => (match.startsWith('/') ? ' ' : match),
  );
}

export function extractJavaClassNameFromSource(file: VirtualFileEntry): string {
  const cleaned = stripJavaCommentsAndStrings(file.content);
  const pkgMatch = cleaned.match(/^\s*package\s+([A-Za-z_][\w.]*)\s*;/m);
  const pkgPrefix = pkgMatch?.[1] ? `${pkgMatch[1]}.` : '';

  const classRegex = /\b(?:(?:public|final|abstract|static)\s+)*class\s+([A-Za-z_]\w*)\b/g;
  const classes: Array<{ name: string; index: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = classRegex.exec(cleaned)) !== null) {
    classes.push({ name: match[1]!, index: match.index });
  }

  const mainMatch = MAIN_METHOD_REGEX.exec(cleaned);
  if (mainMatch && classes.length > 0) {
    // Pick the nearest enclosing/preceding class declaration before `main`
    let candidate = classes[0]!;
    for (const cls of classes) {
      if (cls.index <= mainMatch.index) {
        candidate = cls;
      } else {
        break;
      }
    }
    return `${pkgPrefix}${candidate.name}`;
  }

  const publicClass = cleaned.match(/\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)\b/);
  if (publicClass?.[1]) {
    return `${pkgPrefix}${publicClass[1]}`;
  }

  if (classes.length === 1) {
    return `${pkgPrefix}${classes[0]!.name}`;
  }

  const norm = normalizePath(file.path);
  const slash = norm.lastIndexOf('/');
  const base = (slash >= 0 ? norm.slice(slash + 1) : norm).replace(/\.java$/i, '');
  return `${pkgPrefix}${base}`;
}

export function resolveJavaExecutionTarget(
  files: VirtualFileEntry[],
  preferredEntry?: string,
): { entryFile: string; mainClass: string } | null {
  const javaFiles = files.filter((f) => normalizePath(f.path).toLowerCase().endsWith('.java'));
  if (javaFiles.length === 0) return null;

  if (preferredEntry) {
    const targetNorm = normalizePath(preferredEntry).toLowerCase();
    const exact = javaFiles.find((f) => normalizePath(f.path).toLowerCase() === targetNorm);
    if (!exact) return null;
    return {
      entryFile: normalizePath(exact.path),
      mainClass: extractJavaClassNameFromSource(exact),
    };
  }

  const withMain = javaFiles.find((f) => MAIN_METHOD_REGEX.test(stripJavaCommentsAndStrings(f.content)));
  if (withMain) {
    return {
      entryFile: normalizePath(withMain.path),
      mainClass: extractJavaClassNameFromSource(withMain),
    };
  }

  const namedMain = javaFiles.find((f) => /(^|\/)Main\.java$/i.test(normalizePath(f.path)));
  const selected = namedMain ?? javaFiles[0]!;
  return {
    entryFile: normalizePath(selected.path),
    mainClass: extractJavaClassNameFromSource(selected),
  };
}

export function detectJavaMainClass(
  files: VirtualFileEntry[],
  preferredEntry?: string,
): string | null {
  return resolveJavaExecutionTarget(files, preferredEntry)?.mainClass ?? null;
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
      executionId?: string;
      projectId?: string;
      files: VirtualFileEntry[];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ): BrowserInteractiveSession {
    const executionId = request.executionId ?? generateExecutionId('java');
    const projectId = request.projectId ?? 'default';
    const target = resolveJavaExecutionTarget(request.files, request.entryFile);

    if (!target) {
      const missingMsg = request.entryFile
        ? `Java source file not found: ${request.entryFile}\n`
        : 'No .java source files found in project.\n';
      callbacks.onStderr(executionId, missingMsg);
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
        callbacks.onStderr(executionId, String(msg.output ?? 'Java compilation failed.\n'));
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
      callbacks.onStderr(executionId, `Java worker error: ${err.message}\n`);
      finish('error', 1, Math.round(performance.now() - startedAt), false);
    };

    if (!sab) {
      callbacks.onStderr(
        executionId,
        '[Notice] SharedArrayBuffer unavailable (crossOriginIsolated is false); interactive Java stdin requires COOP/COEP headers.\n',
      );
    }

    worker.postMessage({
      type: 'run',
      executionId,
      files: request.files,
      entryFile: target.entryFile,
      mainClass: target.mainClass,
      maxOutputBytes,
      sab,
      bufferedStdin: '',
    });

    return {
      executionId,
      projectId,
      entryFile: target.entryFile,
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
    const executionId = request.executionId ?? generateExecutionId('java_batch');
    const target = resolveJavaExecutionTarget(request.files, request.entryFile);

    if (!target) {
      const missingMsg = request.entryFile
        ? `Java source file not found: ${request.entryFile}`
        : 'No .java source files found in project.';
      return Promise.resolve({
        executionId,
        status: 'internal_error',
        stdout: '',
        stderr: missingMsg,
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
          executionId,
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
          const out = String(msg.output ?? 'Java compilation failed.');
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
        files: request.files,
        entryFile: target.entryFile,
        mainClass: target.mainClass,
        compileOnly: Boolean(request.compileOnly),
        maxOutputBytes,
        bufferedStdin: request.stdin,
      });
    });
  }
}
