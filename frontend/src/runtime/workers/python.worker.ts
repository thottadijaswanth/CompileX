import {
  createBufferedStdinSource,
  createWorkerSabStdinSource,
  type StdinByteSource,
} from '../sabStdin';
import type { VirtualFileEntry } from '../types';
import { sanitizeVirtualPath } from './workerHelpers';

interface RunRequestMessage {
  type: 'run';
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

  const startWall = performance.now();
  let totalOutputBytes = 0;
  let truncated = false;

  try {
    self.postMessage({ type: 'status', status: 'loading_runtime', message: 'Loading Python (Pyodide)...' });
    const pyodide = await ensurePyodide(msg.baseUrl);

    const workspaceRoot = '/workspace';
    pyodide.FS.mkdirTree(workspaceRoot);
    clearWorkspaceDir(pyodide.FS, workspaceRoot);

    for (const file of msg.files) {
      const safeRel = sanitizeVirtualPath(file.path);
      const fullPath = `${workspaceRoot}/${safeRel}`;
      const slashIdx = fullPath.lastIndexOf('/');
      if (slashIdx > 0) {
        pyodide.FS.mkdirTree(fullPath.slice(0, slashIdx));
      }
      pyodide.FS.writeFile(fullPath, file.content);
    }

    const safeEntry = sanitizeVirtualPath(msg.entryFile);
    const stdinSource: StdinByteSource = msg.sab
      ? createWorkerSabStdinSource(msg.sab, () => {
          self.postMessage({ type: 'waiting_stdin' });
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
          self.postMessage({ type: channel, data: text });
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

    self.postMessage({ type: 'status', status: 'running', message: 'Running Python...' });
    const runStarted = performance.now();

    const runnerScript = `
import os, sys, runpy
os.chdir(${JSON.stringify(workspaceRoot)})
if ${JSON.stringify(workspaceRoot)} not in sys.path:
    sys.path.insert(0, ${JSON.stringify(workspaceRoot)})
for _k in list(sys.modules.keys()):
    _mod = sys.modules.get(_k)
    _file = getattr(_mod, '__file__', None)
    if isinstance(_file, str) and _file.startswith(${JSON.stringify(workspaceRoot)}):
        sys.modules.pop(_k, None)
runpy.run_path(${JSON.stringify(`${workspaceRoot}/${safeEntry}`)}, run_name='__main__')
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
        self.postMessage({ type: 'stderr', data: `${message}\n` });
      }
    }

    const tailOut = outDecoder.decode();
    if (tailOut) self.postMessage({ type: 'stdout', data: tailOut });
    const tailErr = errDecoder.decode();
    if (tailErr) self.postMessage({ type: 'stderr', data: tailErr });

    self.postMessage({
      type: 'exit',
      status: finalStatus,
      exitCode,
      durationMs: Math.round(performance.now() - runStarted),
      truncated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ type: 'stderr', data: `Python runtime error: ${message}\n` });
    self.postMessage({
      type: 'exit',
      status: 'error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - startWall),
      truncated,
    });
  }
};
