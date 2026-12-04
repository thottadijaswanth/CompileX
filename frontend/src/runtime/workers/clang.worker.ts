import {
  createBufferedStdinSource,
  createWorkerSabStdinSource,
  type StdinByteSource,
} from '../sabStdin';
import { runWasiModule } from '../wasiHost';
import type { VirtualFileEntry } from '../types';
import { sanitizeVirtualPath } from './workerHelpers';

interface ClangRunMessage {
  type: 'run';
  executionId: string;
  language: 'c' | 'cpp';
  clangModuleUrl: string;
  files: VirtualFileEntry[];
  entryFile?: string;
  compileOnly?: boolean;
  maxOutputBytes: number;
  sab?: SharedArrayBuffer;
  bufferedStdin?: string;
}

type YoWaspTree = { [name: string]: YoWaspTree | string | Uint8Array };

interface YoWaspClangModule {
  commands: {
    clang: (
      args: string[],
      files: YoWaspTree,
      opts?: {
        stdout?: ((bytes: Uint8Array | null) => void) | null;
        stderr?: ((bytes: Uint8Array | null) => void) | null;
      },
    ) => Promise<YoWaspTree>;
    'clang++': (
      args: string[],
      files: YoWaspTree,
      opts?: {
        stdout?: ((bytes: Uint8Array | null) => void) | null;
        stderr?: ((bytes: Uint8Array | null) => void) | null;
      },
    ) => Promise<YoWaspTree>;
  };
}

let cachedClang: YoWaspClangModule | null = null;
let cachedClangUrl: string | null = null;

function stripCComments(source: string): string {
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match) => (match.startsWith('/') ? ' ' : match),
  );
}

function definesCMain(source: string): boolean {
  return /\b(?:int|void)\s+main\s*\(/.test(stripCComments(source));
}

async function ensureClang(moduleUrl: string): Promise<YoWaspClangModule> {
  if (cachedClang && cachedClangUrl === moduleUrl) {
    return cachedClang;
  }
  const mod = (await import(/* @vite-ignore */ moduleUrl)) as YoWaspClangModule;
  cachedClang = mod;
  cachedClangUrl = moduleUrl;
  return mod;
}

function buildYoWaspTree(files: VirtualFileEntry[]): YoWaspTree {
  const root: YoWaspTree = {};
  for (const file of files) {
    const safeRel = sanitizeVirtualPath(file.path);
    const parts = safeRel.split('/');
    let cursor = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const dir = parts[i]!;
      const existing = cursor[dir];
      if (!existing || typeof existing === 'string' || existing instanceof Uint8Array) {
        cursor[dir] = {};
      }
      cursor = cursor[dir] as YoWaspTree;
    }
    const leaf = parts[parts.length - 1]!;
    cursor[leaf] = file.content;
  }
  return root;
}

self.onmessage = async (event: MessageEvent<ClangRunMessage>) => {
  const msg = event.data;
  if (msg.type !== 'run') return;

  const executionId = msg.executionId || `clang_${Date.now()}`;
  const post = (payload: Record<string, unknown>) => {
    self.postMessage({ ...payload, executionId });
  };

  const compileStarted = performance.now();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let compileLogs = '';

  try {
    post({
      type: 'status',
      status: 'loading_runtime',
      message: `Loading ${msg.language === 'cpp' ? 'Clang++' : 'Clang'} WebAssembly compiler...`,
    });

    const clangMod = await ensureClang(msg.clangModuleUrl);

    const isMatchingLang = (p: string) =>
      msg.language === 'c' ? p.toLowerCase().endsWith('.c') : /\.(cpp|cc|cxx)$/i.test(p);

    const normalizedEntries = msg.files.map((f) => ({
      path: sanitizeVirtualPath(f.path),
      content: f.content,
    }));

    const langFiles = normalizedEntries.filter((f) => isMatchingLang(f.path));
    if (langFiles.length === 0) {
      post({
        type: 'compile_error',
        output: `No ${msg.language.toUpperCase()} source files found.\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    let safeEntry: string | undefined;
    if (msg.entryFile) {
      const requested = sanitizeVirtualPath(msg.entryFile);
      const exact = langFiles.find((f) => f.path.toLowerCase() === requested.toLowerCase());
      if (!exact) {
        post({
          type: 'compile_error',
          output: `Source file not found: ${requested}\n`,
          durationMs: Math.round(performance.now() - compileStarted),
        });
        return;
      }
      safeEntry = exact.path;
    } else {
      const mainFile =
        langFiles.find((f) => definesCMain(f.content)) ?? langFiles[0];
      safeEntry = mainFile?.path;
    }

    const entrySlash = safeEntry ? safeEntry.lastIndexOf('/') : -1;
    const entryDir = entrySlash >= 0 ? safeEntry!.slice(0, entrySlash) : '';
    const multipleMains = langFiles.filter((f) => definesCMain(f.content)).length > 1;

    // Exclude any OTHER file that declares its own main() so independent programs
    // inside the same project never trigger duplicate-symbol errors.
    const sourcePaths = langFiles
      .filter((f) => {
        if (!safeEntry) return true;
        if (f.path.toLowerCase() === safeEntry.toLowerCase()) return true;
        if (definesCMain(f.content)) return false;
        if (multipleMains && entryDir) {
          return f.path.toLowerCase().startsWith(`${entryDir.toLowerCase()}/`);
        }
        return true;
      })
      .map((f) => f.path);

    post({
      type: 'status',
      status: 'compiling',
      message: `Compiling ${safeEntry ?? msg.language.toUpperCase()}...`,
    });

    const sourceTree = buildYoWaspTree(normalizedEntries);
    const includeArgs = entryDir ? ['-I.', `-I${entryDir}`] : ['-I.'];

    const args =
      msg.language === 'c'
        ? [...sourcePaths, '-std=c17', '-Wall', '-Wextra', ...includeArgs, '-o', 'main.wasm']
        : [
            ...sourcePaths,
            '-std=c++20',
            '-fno-exceptions',
            '-Wall',
            '-Wextra',
            ...includeArgs,
            '-o',
            'main.wasm',
          ];

    const collectLog = (bytes: Uint8Array | null) => {
      if (!bytes) return;
      compileLogs += decoder.decode(bytes, { stream: true });
    };

    const cmdFn = msg.language === 'c' ? clangMod.commands.clang : clangMod.commands['clang++'];
    let outputTree: YoWaspTree;
    try {
      outputTree = await cmdFn(args, sourceTree, {
        stdout: collectLog,
        stderr: collectLog,
      });
    } catch (err) {
      const tail = decoder.decode();
      compileLogs += tail;
      const errText =
        compileLogs.trim() || (err instanceof Error ? err.message : 'Compilation failed.');
      post({
        type: 'compile_error',
        output: `${errText}\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const wasmArtifact = outputTree['main.wasm'];
    if (!(wasmArtifact instanceof Uint8Array)) {
      post({
        type: 'compile_error',
        output: compileLogs || 'Compiler produced no main.wasm output.\n',
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    if (compileLogs.trim()) {
      post({ type: 'stderr', data: `${compileLogs.trim()}\n` });
    }

    if (msg.compileOnly) {
      post({
        type: 'stdout',
        data: `Compiled ${safeEntry ?? msg.language} successfully.\n`,
      });
      post({
        type: 'exit',
        status: 'completed',
        exitCode: 0,
        durationMs: Math.round(performance.now() - compileStarted),
        truncated: false,
      });
      return;
    }

    const stdinSource: StdinByteSource = msg.sab
      ? createWorkerSabStdinSource(msg.sab, () => {
          post({ type: 'waiting_stdin' });
        })
      : createBufferedStdinSource(msg.bufferedStdin ?? '');

    post({
      type: 'status',
      status: 'running',
      message: `Running ${safeEntry ?? msg.language.toUpperCase()}...`,
    });

    const runStarted = performance.now();
    const result = await runWasiModule(wasmArtifact, {
      args: ['main.wasm'],
      stdinSource,
      maxOutputBytes: msg.maxOutputBytes,
      onStdout: (chunk) => post({ type: 'stdout', data: chunk }),
      onStderr: (chunk) => post({ type: 'stderr', data: chunk }),
    });

    const finalStatus = result.truncated
      ? 'output_limit_exceeded'
      : result.exitCode === 0
        ? 'completed'
        : 'runtime_error';

    post({
      type: 'exit',
      status: finalStatus,
      exitCode: result.exitCode,
      durationMs: Math.round(performance.now() - runStarted),
      truncated: result.truncated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: 'stderr', data: `WASI execution error: ${message}\n` });
    post({
      type: 'exit',
      status: 'runtime_error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - compileStarted),
      truncated: false,
    });
  }
};
