import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { ExecutionLimits, SourceFileInput } from '../types/execution.js';
import {
  normalizeAndValidateRelativePath,
  resolveInsideWorkspace,
} from '../security/validation.js';
import {
  cleanupRunWorkspace,
  createRunWorkspace,
  killProcessTree,
} from '../sandbox/localProcessTree.js';
import { buildSanitizedEnv, resolveToolchains } from '../execution/runners/toolchain.js';

export const TerminalExecSchema = z.object({
  command: z.string().min(1).max(1000),
  cwd: z.string().max(260).default(''),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(260),
        content: z.string().max(512 * 1024),
      }),
    )
    .max(64),
  folders: z.array(z.string().min(1).max(260)).max(64).default([]),
});

export type TerminalExecPayload = z.infer<typeof TerminalExecSchema>;

export interface TerminalExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  cwd: string;
  createdFolders: string[];
  createdFiles: SourceFileInput[];
  deletedPaths: string[];
  clear?: boolean;
}

const SHELL_METACHARS = /[;&|`$<>()\r\n]/;

export const SUPPORTED_TERMINAL_COMMANDS = [
  'ls',
  'dir',
  'pwd',
  'cd',
  'mkdir',
  'touch',
  'cat',
  'rm',
  'clear',
  'help',
  'gcc',
  'g++',
  'javac',
  'java',
  'python',
  'python3',
] as const;

export function tokenizeCommandLine(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];
  if (SHELL_METACHARS.test(trimmed)) {
    throw new Error(
      'Shell operators (;, &&, ||, |, >, <, $, `, subshells) are not permitted in the restricted terminal.',
    );
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }

  if (quote) {
    throw new Error('Unterminated quote in command.');
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export function resolveTerminalPath(cwd: string, target: string): string {
  const cleanCwd = cwd ? normalizeAndValidateRelativePath(cwd) : '';
  const raw = target.trim().replace(/\\/g, '/');

  if (!raw || raw === '.') return cleanCwd;
  if (raw === '/' || raw === '~') return '';
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new Error(`Access outside project workspace is denied: "${target}"`);
  }

  const baseSegments = cleanCwd ? cleanCwd.split('/') : [];
  const parts = raw.split('/');

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (baseSegments.length === 0) {
        throw new Error('Cannot navigate above project root.');
      }
      baseSegments.pop();
      continue;
    }
    const safe = normalizeAndValidateRelativePath(part);
    baseSegments.push(safe);
  }

  return baseSegments.join('/');
}

function runSandboxProcess(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  maxOutputBytes: number,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let totalBytes = 0;
    let timedOut = false;
    let truncated = false;
    let settled = false;

    const collect = (target: Buffer[], chunk: Buffer) => {
      if (truncated) return;
      const rem = maxOutputBytes - totalBytes;
      if (chunk.length > rem) {
        target.push(chunk.subarray(0, Math.max(0, rem)));
        totalBytes = maxOutputBytes;
        truncated = true;
        void killProcessTree(child);
        return;
      }
      target.push(chunk);
      totalBytes += chunk.length;
    };

    child.stdout?.on('data', (c: Buffer) => collect(outChunks, c));
    child.stderr?.on('data', (c: Buffer) => collect(errChunks, c));

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child);
    }, timeoutMs);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout: '', stderr: err.message });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let stderr = Buffer.concat(errChunks).toString('utf8');
      if (timedOut) stderr = `${stderr}\nCommand timed out after ${timeoutMs}ms.`.trim();
      if (truncated) stderr = `${stderr}\nOutput truncated (limit exceeded).`.trim();
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr,
      });
    });
  });
}

export async function executeRestrictedTerminalCommand(
  payload: TerminalExecPayload,
  limits: ExecutionLimits,
): Promise<TerminalExecResult> {
  const tokens = tokenizeCommandLine(payload.command);
  const currentCwd = payload.cwd ? normalizeAndValidateRelativePath(payload.cwd) : '';

  if (tokens.length === 0) {
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd: currentCwd,
      createdFolders: [],
      createdFiles: [],
      deletedPaths: [],
    };
  }

  const cmd = tokens[0]!;
  const args = tokens.slice(1);

  if (cmd === 'clear') {
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd: currentCwd,
      createdFolders: [],
      createdFiles: [],
      deletedPaths: [],
      clear: true,
    };
  }

  if (cmd === 'help') {
    return {
      exitCode: 0,
      stdout:
        'Supported restricted project commands:\n' +
        '  Filesystem : ls, dir, pwd, cd <dir>, mkdir <dir>, touch <file>, cat <file>, rm <path>, clear, help\n' +
        '  Compilers  : gcc <args>, g++ <args>, javac <args>, java <args>, python <args>\n' +
        'Commands are confined strictly to the current project workspace.\n',
      stderr: '',
      cwd: currentCwd,
      createdFolders: [],
      createdFiles: [],
      deletedPaths: [],
    };
  }

  if (cmd === 'pwd') {
    return {
      exitCode: 0,
      stdout: currentCwd ? `/${currentCwd}\n` : '/\n',
      stderr: '',
      cwd: currentCwd,
      createdFolders: [],
      createdFiles: [],
      deletedPaths: [],
    };
  }

  // Materialize project files and folders into ephemeral sandbox dir
  const normalizedFiles: SourceFileInput[] = payload.files.map((f) => ({
    path: normalizeAndValidateRelativePath(f.path),
    content: f.content,
  }));
  const workspaceDir = await createRunWorkspace(normalizedFiles);

  try {
    for (const folder of payload.folders) {
      const safeFolder = normalizeAndValidateRelativePath(folder);
      const absFolder = resolveInsideWorkspace(workspaceDir, safeFolder);
      await fs.mkdir(absFolder, { recursive: true });
    }

    const absCwd = currentCwd
      ? resolveInsideWorkspace(workspaceDir, currentCwd)
      : workspaceDir;

    if (cmd === 'cd') {
      const target = args[0] ?? '';
      const nextRel = resolveTerminalPath(currentCwd, target);
      if (nextRel) {
        const nextAbs = resolveInsideWorkspace(workspaceDir, nextRel);
        const stat = await fs.stat(nextAbs).catch(() => null);
        if (!stat || !stat.isDirectory()) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: `cd: ${target}: No such directory\n`,
            cwd: currentCwd,
            createdFolders: [],
            createdFiles: [],
            deletedPaths: [],
          };
        }
      }
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        cwd: nextRel,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'ls' || cmd === 'dir') {
      const targetRel = args[0] ? resolveTerminalPath(currentCwd, args[0]) : currentCwd;
      const targetAbs = targetRel
        ? resolveInsideWorkspace(workspaceDir, targetRel)
        : workspaceDir;
      const entries = await fs.readdir(targetAbs, { withFileTypes: true }).catch(() => null);
      if (!entries) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `${cmd}: cannot access '${args[0] ?? '.'}': No such directory\n`,
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const names = entries
        .filter((e) => e.name !== '.tmp' && e.name !== '.classes')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      return {
        exitCode: 0,
        stdout: names.length > 0 ? `${names.join('  ')}\n` : '',
        stderr: '',
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'mkdir') {
      if (args.length === 0) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'mkdir: missing operand\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const createdFolders: string[] = [];
      for (const arg of args) {
        if (arg.startsWith('-')) continue;
        const rel = resolveTerminalPath(currentCwd, arg);
        if (!rel) continue;
        const abs = resolveInsideWorkspace(workspaceDir, rel);
        await fs.mkdir(abs, { recursive: true });
        createdFolders.push(rel);
      }
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        cwd: currentCwd,
        createdFolders,
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'touch') {
      if (args.length === 0) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'touch: missing file operand\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const createdFiles: SourceFileInput[] = [];
      for (const arg of args) {
        const rel = resolveTerminalPath(currentCwd, arg);
        if (!rel) continue;
        const abs = resolveInsideWorkspace(workspaceDir, rel);
        const exists = await fs.stat(abs).catch(() => null);
        if (!exists) {
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, '', 'utf8');
          createdFiles.push({ path: rel, content: '' });
        }
      }
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        cwd: currentCwd,
        createdFolders: [],
        createdFiles,
        deletedPaths: [],
      };
    }

    if (cmd === 'cat') {
      if (args.length === 0) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'cat: missing file operand\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const rel = resolveTerminalPath(currentCwd, args[0]!);
      if (!rel) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'cat: cannot read project root directory\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const abs = resolveInsideWorkspace(workspaceDir, rel);
      const stat = await fs.stat(abs).catch(() => null);
      if (!stat || stat.isDirectory()) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `cat: ${args[0]}: No such file\n`,
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const text = await fs.readFile(abs, 'utf8');
      return {
        exitCode: 0,
        stdout: text.endsWith('\n') ? text : `${text}\n`,
        stderr: '',
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'rm') {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'rm: missing operand\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const deletedPaths: string[] = [];
      for (const t of targets) {
        const rel = resolveTerminalPath(currentCwd, t);
        if (!rel) {
          throw new Error('Refusing to remove project root.');
        }
        const abs = resolveInsideWorkspace(workspaceDir, rel);
        await fs.rm(abs, { recursive: true, force: false });
        deletedPaths.push(rel);
      }
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths,
      };
    }

    // Validate all non-flag path arguments for compiler/runtime commands
    for (const arg of args) {
      if (arg.startsWith('-')) continue;
      if (arg.includes('/') || arg.includes('\\') || arg.includes('..')) {
        resolveTerminalPath(currentCwd, arg);
      }
    }

    const toolchains = resolveToolchains();

    if (cmd === 'gcc' || cmd === 'g++') {
      const exe = cmd === 'gcc' ? toolchains.gcc : toolchains.gpp;
      if (!exe) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `${cmd} is not installed on the server.\n`,
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const env = buildSanitizedEnv(workspaceDir, [path.dirname(exe)]);
      const res = await runSandboxProcess(
        exe,
        args,
        absCwd,
        env,
        limits.compileTimeoutMs,
        limits.maxOutputBytes,
      );
      return {
        ...res,
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'javac') {
      if (!toolchains.javac) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'javac is not installed on the server.\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.javac)]);
      const res = await runSandboxProcess(
        toolchains.javac,
        args,
        absCwd,
        env,
        limits.compileTimeoutMs,
        limits.maxOutputBytes,
      );
      return {
        ...res,
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'java') {
      if (!toolchains.java || !toolchains.javac) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'Java runtime is not installed on the server.\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.java)]);
      // If a .class file isn't present yet (because each terminal request is stateless), compile local .java files first
      const classFiles = await fs.readdir(absCwd).catch(() => []);
      if (!classFiles.some((f) => f.endsWith('.class'))) {
        const javaSources = classFiles.filter((f) => f.endsWith('.java'));
        if (javaSources.length > 0) {
          const compileRes = await runSandboxProcess(
            toolchains.javac,
            javaSources,
            absCwd,
            env,
            limits.compileTimeoutMs,
            limits.maxOutputBytes,
          );
          if (compileRes.exitCode !== 0) {
            return {
              ...compileRes,
              cwd: currentCwd,
              createdFolders: [],
              createdFiles: [],
              deletedPaths: [],
            };
          }
        }
      }

      const res = await runSandboxProcess(
        toolchains.java,
        ['-Xmx256m', ...args],
        absCwd,
        env,
        limits.timeoutMs,
        limits.maxOutputBytes,
      );
      return {
        ...res,
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    if (cmd === 'python' || cmd === 'python3') {
      if (!toolchains.python) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'Python is not installed on the server.\n',
          cwd: currentCwd,
          createdFolders: [],
          createdFiles: [],
          deletedPaths: [],
        };
      }
      const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.python)]);
      env.PYTHONPATH = workspaceDir;
      const res = await runSandboxProcess(
        toolchains.python,
        ['-u', ...args],
        absCwd,
        env,
        limits.timeoutMs,
        limits.maxOutputBytes,
      );
      return {
        ...res,
        cwd: currentCwd,
        createdFolders: [],
        createdFiles: [],
        deletedPaths: [],
      };
    }

    return {
      exitCode: 127,
      stdout: '',
      stderr: `Command "${cmd}" is not allowed in the restricted terminal. Type "help" to list supported commands.\n`,
      cwd: currentCwd,
      createdFolders: [],
      createdFiles: [],
      deletedPaths: [],
    };
  } finally {
    await cleanupRunWorkspace(workspaceDir);
  }
}
