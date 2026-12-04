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
  language: 'c' | 'cpp';
  clangModuleUrl: string;
  files: VirtualFileEntry[];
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

  const compileStarted = performance.now();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let compileLogs = '';

  try {
    self.postMessage({
      type: 'status',
      status: 'loading_runtime',
      message: `Loading ${msg.language === 'cpp' ? 'Clang++' : 'Clang'} WebAssembly compiler...`,
    });

    const clangMod = await ensureClang(msg.clangModuleUrl);

    self.postMessage({
      type: 'status',
      status: 'compiling',
      message: `Compiling ${msg.language.toUpperCase()}...`,
    });

    const sourceTree = buildYoWaspTree(msg.files);
    const sourcePaths = msg.files
      .map((f) => sanitizeVirtualPath(f.path))
      .filter((p) =>
        msg.language === 'c'
          ? p.toLowerCase().endsWith('.c')
          : /\.(cpp|cc|cxx)$/i.test(p),
      );

    if (sourcePaths.length === 0) {
      self.postMessage({
        type: 'compile_error',
        output: `No ${msg.language.toUpperCase()} source files found.`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const args =
      msg.language === 'c'
        ? [...sourcePaths, '-std=c17', '-Wall', '-Wextra', '-I.', '-o', 'main.wasm']
        : [
            ...sourcePaths,
            '-std=c++20',
            '-fno-exceptions',
            '-Wall',
            '-Wextra',
            '-I.',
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
      self.postMessage({
        type: 'compile_error',
        output: `${errText}\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const wasmArtifact = outputTree['main.wasm'];
    if (!(wasmArtifact instanceof Uint8Array)) {
      self.postMessage({
        type: 'compile_error',
        output: compileLogs || 'Compiler produced no main.wasm output.\n',
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const stdinSource: StdinByteSource = msg.sab
      ? createWorkerSabStdinSource(msg.sab, () => {
          self.postMessage({ type: 'waiting_stdin' });
        })
      : createBufferedStdinSource(msg.bufferedStdin ?? '');

    self.postMessage({
      type: 'status',
      status: 'running',
      message: `Running ${msg.language.toUpperCase()}...`,
    });

    const runStarted = performance.now();
    const result = await runWasiModule(wasmArtifact, {
      args: ['main.wasm'],
      stdinSource,
      maxOutputBytes: msg.maxOutputBytes,
      onStdout: (chunk) => self.postMessage({ type: 'stdout', data: chunk }),
      onStderr: (chunk) => self.postMessage({ type: 'stderr', data: chunk }),
    });

    const finalStatus = result.truncated
      ? 'output_limit_exceeded'
      : result.exitCode === 0
        ? 'completed'
        : 'runtime_error';

    self.postMessage({
      type: 'exit',
      status: finalStatus,
      exitCode: result.exitCode,
      durationMs: Math.round(performance.now() - runStarted),
      truncated: result.truncated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ type: 'stderr', data: `WASI execution error: ${message}\n` });
    self.postMessage({
      type: 'exit',
      status: 'runtime_error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - compileStarted),
      truncated: false,
    });
  }
};
