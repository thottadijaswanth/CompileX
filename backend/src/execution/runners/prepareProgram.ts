import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ExecutionLimits, LanguageId, SourceFileInput } from '../../types/execution.js';
import { killProcessTree } from '../../sandbox/localProcessTree.js';
import {
  buildSanitizedEnv,
  detectJavaMainClass,
  getCompilerFilesForLanguage,
  selectPythonEntryFile,
  type ToolchainPaths,
} from './toolchain.js';

export type PreparedProgram =
  | {
      ok: true;
      command: string;
      args: string[];
      env: NodeJS.ProcessEnv;
    }
  | {
      ok: false;
      compileOutput: string;
    };

function runCompilerCommand(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  maxOutputBytes: number,
): Promise<{ exitCode: number | null; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let timedOut = false;
    let settled = false;

    const appendChunk = (chunk: Buffer) => {
      if (totalBytes >= maxOutputBytes) return;
      const remaining = maxOutputBytes - totalBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      chunks.push(slice);
      totalBytes += slice.length;
    };

    child.stdout?.on('data', appendChunk);
    child.stderr?.on('data', appendChunk);

    const timer = setTimeout(() => {
      timedOut = true;
      void killProcessTree(child);
    }, timeoutMs);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        output: `Failed to invoke compiler (${command}): ${err.message}`,
        timedOut: false,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString('utf8');
      resolve({
        exitCode: code,
        output: timedOut ? `${output}\nCompilation timed out after ${timeoutMs}ms.`.trim() : output,
        timedOut,
      });
    });
  });
}

export async function prepareProgram(
  workspaceDir: string,
  language: LanguageId,
  files: SourceFileInput[],
  entryFile: string | undefined,
  toolchains: ToolchainPaths,
  limits: ExecutionLimits,
): Promise<PreparedProgram> {
  const isWin = process.platform === 'win32';

  if (language === 'c') {
    if (!toolchains.gcc) {
      return { ok: false, compileOutput: 'GCC compiler not found on server.' };
    }
    const cFiles = getCompilerFilesForLanguage('c', files);
    const outExe = path.join(workspaceDir, isWin ? 'program.exe' : 'program');
    const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.gcc)]);
    const res = await runCompilerCommand(
      toolchains.gcc,
      ['-std=c17', '-Wall', '-Wextra', '-I.', ...cFiles, '-o', outExe],
      workspaceDir,
      env,
      limits.compileTimeoutMs,
      limits.maxOutputBytes,
    );
    if (res.timedOut || res.exitCode !== 0) {
      return {
        ok: false,
        compileOutput: res.output || `GCC exited with code ${res.exitCode}`,
      };
    }
    return { ok: true, command: outExe, args: [], env };
  }

  if (language === 'cpp') {
    if (!toolchains.gpp) {
      return { ok: false, compileOutput: 'G++ compiler not found on server.' };
    }
    const cppFiles = getCompilerFilesForLanguage('cpp', files);
    const outExe = path.join(workspaceDir, isWin ? 'program.exe' : 'program');
    const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.gpp)]);
    const res = await runCompilerCommand(
      toolchains.gpp,
      ['-std=c++20', '-Wall', '-Wextra', '-I.', ...cppFiles, '-o', outExe],
      workspaceDir,
      env,
      limits.compileTimeoutMs,
      limits.maxOutputBytes,
    );
    if (res.timedOut || res.exitCode !== 0) {
      return {
        ok: false,
        compileOutput: res.output || `G++ exited with code ${res.exitCode}`,
      };
    }
    return { ok: true, command: outExe, args: [], env };
  }

  if (language === 'java') {
    if (!toolchains.javac || !toolchains.java) {
      return { ok: false, compileOutput: 'Java JDK (javac/java) not found on server.' };
    }
    const javaFiles = getCompilerFilesForLanguage('java', files);
    const classesDir = path.join(workspaceDir, '.classes');
    await fs.mkdir(classesDir, { recursive: true });
    const env = buildSanitizedEnv(workspaceDir, [
      path.dirname(toolchains.javac),
      path.dirname(toolchains.java),
    ]);

    const res = await runCompilerCommand(
      toolchains.javac,
      ['-encoding', 'UTF-8', '-d', classesDir, ...javaFiles],
      workspaceDir,
      env,
      limits.compileTimeoutMs,
      limits.maxOutputBytes,
    );
    if (res.timedOut || res.exitCode !== 0) {
      return {
        ok: false,
        compileOutput: res.output || `javac exited with code ${res.exitCode}`,
      };
    }

    const mainClass = detectJavaMainClass(files, entryFile);
    return {
      ok: true,
      command: toolchains.java,
      args: ['-cp', classesDir, '-Xmx256m', mainClass],
      env,
    };
  }

  // Python
  if (!toolchains.python) {
    return { ok: false, compileOutput: 'Python interpreter not found on server.' };
  }
  const entryPy = selectPythonEntryFile(files, entryFile);
  const env = buildSanitizedEnv(workspaceDir, [path.dirname(toolchains.python)]);
  env.PYTHONPATH = workspaceDir;
  return {
    ok: true,
    command: toolchains.python,
    args: ['-u', entryPy],
    env,
  };
}
