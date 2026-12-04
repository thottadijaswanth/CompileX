import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { LanguageId, SourceFileInput } from '../../types/execution.js';

export interface ToolchainPaths {
  gcc: string | null;
  gpp: string | null;
  javac: string | null;
  java: string | null;
  python: string | null;
}

function firstExisting(candidates: Array<string | undefined>): string | null {
  for (const item of candidates) {
    if (!item) continue;
    if (fs.existsSync(item)) return item;
  }
  return null;
}

function findInPath(exeName: string): string | null {
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const full = path.join(dir, exeName);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

export function resolveToolchains(): ToolchainPaths {
  const isWin = process.platform === 'win32';
  const ext = isWin ? '.exe' : '';

  const msysBin = 'C:\\msys64\\ucrt64\\bin';
  const jdk22Bin = 'C:\\Program Files\\Java\\jdk-22\\bin';

  const gcc =
    firstExisting([
      process.env.COMPILEX_GCC_PATH,
      isWin ? path.join(msysBin, 'gcc.exe') : undefined,
    ]) ?? findInPath(`gcc${ext}`);

  const gpp =
    firstExisting([
      process.env.COMPILEX_GPP_PATH,
      isWin ? path.join(msysBin, 'g++.exe') : undefined,
    ]) ?? findInPath(`g++${ext}`);

  const javac =
    firstExisting([
      process.env.COMPILEX_JAVAC_PATH,
      isWin ? path.join(jdk22Bin, 'javac.exe') : undefined,
      process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', `javac${ext}`) : undefined,
    ]) ?? findInPath(`javac${ext}`);

  const java =
    firstExisting([
      process.env.COMPILEX_JAVA_PATH,
      isWin ? path.join(jdk22Bin, 'java.exe') : undefined,
      process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', `java${ext}`) : undefined,
    ]) ?? findInPath(`java${ext}`);

  const python =
    firstExisting([
      process.env.COMPILEX_PYTHON_PATH,
      isWin ? path.join(msysBin, 'python.exe') : undefined,
      isWin
        ? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Python', 'Python312', 'python.exe')
        : undefined,
    ]) ??
    findInPath(`python3${ext}`) ??
    findInPath(`python${ext}`);

  return { gcc, gpp, javac, java, python };
}

export function buildSanitizedEnv(
  workspaceDir: string,
  extraBinDirs: string[] = [],
): NodeJS.ProcessEnv {
  const uniqueDirs = Array.from(new Set(extraBinDirs.filter(Boolean)));
  const env: NodeJS.ProcessEnv = {
    PATH: uniqueDirs.join(path.delimiter),
    TEMP: path.join(workspaceDir, '.tmp'),
    TMP: path.join(workspaceDir, '.tmp'),
    LANG: 'C.UTF-8',
    PYTHONUNBUFFERED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  };

  if (process.platform === 'win32' && process.env.SystemRoot) {
    env.SystemRoot = process.env.SystemRoot;
  }

  return env;
}

export function detectJavaMainClass(
  files: SourceFileInput[],
  entryFile?: string,
): string {
  const javaFiles = files.filter((f) => f.path.toLowerCase().endsWith('.java'));
  if (javaFiles.length === 0) {
    throw new Error('No .java source files found in project.');
  }

  const extractClassName = (file: SourceFileInput): string => {
    const base = path.posix.basename(file.path, '.java');
    const pkgMatch = file.content.match(/^\s*package\s+([A-Za-z_][\w.]*)\s*;/m);
    return pkgMatch?.[1] ? `${pkgMatch[1]}.${base}` : base;
  };

  if (entryFile) {
    const exact = javaFiles.find(
      (f) => f.path.toLowerCase() === entryFile.toLowerCase(),
    );
    if (exact) return extractClassName(exact);
  }

  const mainMethodRegex =
    /\bpublic\s+static\s+void\s+main\s*\(\s*String\b|\bstatic\s+public\s+void\s+main\s*\(\s*String\b/;

  const withMain = javaFiles.find((f) => mainMethodRegex.test(f.content));
  if (withMain) return extractClassName(withMain);

  const namedMain = javaFiles.find(
    (f) => path.posix.basename(f.path).toLowerCase() === 'main.java',
  );
  if (namedMain) return extractClassName(namedMain);

  return extractClassName(javaFiles[0]!);
}

export function selectPythonEntryFile(
  files: SourceFileInput[],
  entryFile?: string,
): string {
  const pyFiles = files.filter((f) => f.path.toLowerCase().endsWith('.py'));
  if (pyFiles.length === 0) {
    throw new Error('No .py source files found in project.');
  }

  if (entryFile) {
    const exact = pyFiles.find((f) => f.path.toLowerCase() === entryFile.toLowerCase());
    if (exact) return exact.path;
  }

  const mainPy = pyFiles.find((f) => f.path.toLowerCase() === 'main.py');
  return mainPy ? mainPy.path : pyFiles[0]!.path;
}

export function getCompilerFilesForLanguage(
  language: LanguageId,
  files: SourceFileInput[],
): string[] {
  if (language === 'c') {
    const cFiles = files.filter((f) => f.path.toLowerCase().endsWith('.c')).map((f) => f.path);
    if (cFiles.length === 0) throw new Error('No .c source files found in project.');
    return cFiles;
  }
  if (language === 'cpp') {
    const cppFiles = files
      .filter((f) => /\.(cpp|cc|cxx)$/i.test(f.path))
      .map((f) => f.path);
    if (cppFiles.length === 0) throw new Error('No C++ (.cpp/.cc/.cxx) source files found in project.');
    return cppFiles;
  }
  if (language === 'java') {
    const javaFiles = files.filter((f) => f.path.toLowerCase().endsWith('.java')).map((f) => f.path);
    if (javaFiles.length === 0) throw new Error('No .java source files found in project.');
    return javaFiles;
  }
  return files.filter((f) => f.path.toLowerCase().endsWith('.py')).map((f) => f.path);
}

export async function probeToolchainVersion(
  exePath: string | null,
  args: string[],
): Promise<string | null> {
  if (!exePath) return null;
  return new Promise((resolve) => {
    execFile(exePath, args, { timeout: 3000 }, (err, stdout, stderr) => {
      if (err) {
        resolve(null);
        return;
      }
      const line = `${stdout}\n${stderr}`.trim().split(/\r?\n/)[0] ?? 'available';
      resolve(line);
    });
  });
}
