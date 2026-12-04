import {
  createBufferedStdinSource,
  createWorkerSabStdinSource,
  type StdinByteSource,
} from '../sabStdin';
import type { VirtualFileEntry } from '../types';
import { sanitizeVirtualPath } from './workerHelpers';

interface RunRequestMessage {
  type: 'run';
  executionId: string;
  baseUrl: string;
  files: VirtualFileEntry[];
  entryFile: string;
  maxOutputBytes: number;
  sab?: SharedArrayBuffer;
  bufferedStdin?: string;
}

interface PyodideInstance {
  FS: {
    mkdirTree: (path: string) => void;
    writeFile: (path: string, data: string | Uint8Array) => void;
    rmdir?: (path: string) => void;
    readdir: (path: string) => string[];
    stat: (path: string) => { mode: number };
    isDir: (mode: number) => boolean;
    unlink: (path: string) => void;
  };
  setStdin: (opts: {
    stdin?: () => string | null;
    autoEOF?: boolean;
    isatty?: boolean;
  }) => void;
  setStdout: (opts: { write: (buf: Uint8Array) => number; isatty?: boolean }) => void;
  setStderr: (opts: { write: (buf: Uint8Array) => number; isatty?: boolean }) => void;
  runPythonAsync: (code: string) => Promise<unknown>;
}

let cachedPyodide: PyodideInstance | null = null;
let cachedBaseUrl: string | null = null;

function clearWorkspaceDir(fs: PyodideInstance['FS'], dirPath: string): void {
  let entries: string[];
  try {
    entries = fs.readdir(dirPath);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === '.' || name === '..') continue;
    const full = `${dirPath}/${name}`;
    try {
      const st = fs.stat(full);
      if (fs.isDir(st.mode)) {
        clearWorkspaceDir(fs, full);
        fs.rmdir?.(full);
      } else {
        fs.unlink(full);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function ensurePyodide(baseUrl: string): Promise<PyodideInstance> {
  if (cachedPyodide && cachedBaseUrl === baseUrl) {
    return cachedPyodide;
  }

  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const indexURL = `${normalizedBase}pyodide/`;
  const moduleUrl = `${indexURL}pyodide.mjs`;

  const pyodideModule = (await import(/* @vite-ignore */ moduleUrl)) as {
    loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>;
  };

  cachedPyodide = await pyodideModule.loadPyodide({ indexURL });
  cachedBaseUrl = baseUrl;
  return cachedPyodide;
}

self.onmessage = async (event: MessageEvent<RunRequestMessage>) => {
  const msg = event.data;
  if (msg.type !== 'run') return;

  const executionId = msg.executionId || `python_${Date.now()}`;
  const post = (payload: Record<string, unknown>) => {
    self.postMessage({ ...payload, executionId });
  };

  const startWall = performance.now();
  let totalOutputBytes = 0;
  let truncated = false;

  try {
    post({
      type: 'status',
      status: 'loading_runtime',
      message: 'Loading Python (Pyodide)...',
    });
    const pyodide = await ensurePyodide(msg.baseUrl);

    const workspaceRoot = '/workspace';
    pyodide.FS.mkdirTree(workspaceRoot);
    clearWorkspaceDir(pyodide.FS, workspaceRoot);

    const writtenPaths = new Set<string>();
    for (const file of msg.files) {
      const safeRel = sanitizeVirtualPath(file.path);
      const fullPath = `${workspaceRoot}/${safeRel}`;
      const slashIdx = fullPath.lastIndexOf('/');
      if (slashIdx > 0) {
        pyodide.FS.mkdirTree(fullPath.slice(0, slashIdx));
      }
      pyodide.FS.writeFile(fullPath, file.content);
      writtenPaths.add(safeRel.toLowerCase());
    }

    const safeEntry = sanitizeVirtualPath(msg.entryFile);
    if (!writtenPaths.has(safeEntry.toLowerCase())) {
      post({
        type: 'stderr',
        data: `Python entry file not found: ${safeEntry}\n`,
      });
      post({
        type: 'exit',
        status: 'error',
        exitCode: 1,
        durationMs: Math.round(performance.now() - startWall),
        truncated: false,
      });
      return;
    }

    const stdinSource: StdinByteSource = msg.sab
      ? createWorkerSabStdinSource(msg.sab, () => {
          post({ type: 'waiting_stdin' });
        })
      : createBufferedStdinSource(msg.bufferedStdin ?? '');

    const outDecoder = new TextDecoder('utf-8', { fatal: false });
    const errDecoder = new TextDecoder('utf-8', { fatal: false });

    const forwardChunk = (channel: 'stdout' | 'stderr', buf: Uint8Array): number => {
      if (truncated) {
        throw new Error('__COMPILEX_OUTPUT_LIMIT__');
      }
      const remaining = msg.maxOutputBytes - totalOutputBytes;
      const slice = buf.byteLength > remaining ? buf.subarray(0, Math.max(0, remaining)) : buf;
      if (slice.byteLength > 0) {
        totalOutputBytes += slice.byteLength;
        const text = (channel === 'stdout' ? outDecoder : errDecoder).decode(slice, {
          stream: true,
        });
        if (text) {
          post({ type: channel, data: text });
        }
      }
      if (buf.byteLength > remaining) {
        truncated = true;
        throw new Error('__COMPILEX_OUTPUT_LIMIT__');
      }
      return buf.byteLength;
    };

    const isInteractiveTty = Boolean(msg.sab);

    pyodide.setStdout({
      write: (buf) => forwardChunk('stdout', buf),
      isatty: isInteractiveTty,
    });
    pyodide.setStderr({
      write: (buf) => forwardChunk('stderr', buf),
      isatty: isInteractiveTty,
    });
    pyodide.setStdin({
      stdin: () => stdinSource.readLineText(),
      autoEOF: true,
      isatty: isInteractiveTty,
    });

    post({ type: 'status', status: 'running', message: `Running ${safeEntry}...` });
    const runStarted = performance.now();

    const entryFullPath = `${workspaceRoot}/${safeEntry}`;
    const entrySlash = entryFullPath.lastIndexOf('/');
    const entryDir = entrySlash > 0 ? entryFullPath.slice(0, entrySlash) : workspaceRoot;

    const runnerScript = `
import os, sys, runpy, importlib
os.chdir(${JSON.stringify(workspaceRoot)})
sys.path = [p for p in sys.path if not (isinstance(p, str) and p.startswith(${JSON.stringify(workspaceRoot)}))]
sys.path.insert(0, ${JSON.stringify(workspaceRoot)})
if ${JSON.stringify(entryDir)} != ${JSON.stringify(workspaceRoot)}:
    sys.path.insert(0, ${JSON.stringify(entryDir)})
for _k in list(sys.modules.keys()):
    _mod = sys.modules.get(_k)
    _file = getattr(_mod, '__file__', None)
    if isinstance(_file, str) and _file.startswith(${JSON.stringify(workspaceRoot)}):
        sys.modules.pop(_k, None)
importlib.invalidate_caches()
runpy.run_path(${JSON.stringify(entryFullPath)}, run_name='__main__')
`;

    let exitCode = 0;
    let finalStatus: 'completed' | 'runtime_error' | 'output_limit_exceeded' = 'completed';

    try {
      await pyodide.runPythonAsync(runnerScript);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (truncated || message.includes('__COMPILEX_OUTPUT_LIMIT__')) {
        finalStatus = 'output_limit_exceeded';
        exitCode = 1;
      } else if (message.includes('SystemExit')) {
        const match = message.match(/SystemExit:\s*(-?\d+)/);
        exitCode = match?.[1] ? Number(match[1]) : 0;
        finalStatus = exitCode === 0 ? 'completed' : 'runtime_error';
      } else {
        finalStatus = 'runtime_error';
        exitCode = 1;
        post({ type: 'stderr', data: `${message}\n` });
      }
    }

    const tailOut = outDecoder.decode();
    if (tailOut) post({ type: 'stdout', data: tailOut });
    const tailErr = errDecoder.decode();
    if (tailErr) post({ type: 'stderr', data: tailErr });

    post({
      type: 'exit',
      status: finalStatus,
      exitCode,
      durationMs: Math.round(performance.now() - runStarted),
      truncated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: 'stderr', data: `Python runtime error: ${message}\n` });
    post({
      type: 'exit',
      status: 'error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - startWall),
      truncated,
    });
  }
};
