import type { FileSystemNode, LanguageId, NodeType } from '../types/ide';
import { getNodePath, validateNodeName } from '../utils/fileTree';
import { generateExecutionId } from './executionContext';
import { getBrowserRunner } from './runnerRegistry';
import { extractJavaClassNameFromSource } from './runners/JavaCheerpJRunner';
import type { VirtualFileEntry } from './types';

const SHELL_METACHARS = /[;&|`$<>()\r\n]/;

interface ProjectCompiledTargets {
  javaMainClasses: Map<string, string>;
  nativeExecutables: Map<string, { language: 'c' | 'cpp'; entryFile: string }>;
}

const compiledTargetsByProject = new Map<string, ProjectCompiledTargets>();

function getProjectCompiledTargets(projectId: string): ProjectCompiledTargets {
  let entry = compiledTargetsByProject.get(projectId);
  if (!entry) {
    entry = {
      javaMainClasses: new Map(),
      nativeExecutables: new Map(),
    };
    compiledTargetsByProject.set(projectId, entry);
  }
  return entry;
}

export function clearProjectCompiledTargets(projectId: string): void {
  compiledTargetsByProject.delete(projectId);
}

export interface VirtualTerminalOps {
  projectId: string;
  nodes: FileSystemNode[];
  createNode: (
    projectId: string,
    parentId: string | null,
    name: string,
    type: NodeType,
  ) => { ok: true; data?: string } | { ok: false; error: string };
  deleteNode: (nodeId: string) => void;
}

export interface VirtualTerminalInteractiveRequest {
  language: LanguageId;
  entryFile: string;
  label: string;
}

export interface VirtualTerminalResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  cwd: string;
  clear?: boolean;
  interactiveRun?: VirtualTerminalInteractiveRequest;
}

interface ParsedCompilerFlags {
  positionals: string[];
  outputTarget?: string;
}

const FLAGS_WITH_VALUE = new Set([
  '-o',
  '-d',
  '-cp',
  '-classpath',
  '-sourcepath',
  '-I',
  '-isystem',
  '-include',
  '-x',
  '-target',
  '-encoding',
]);

export function parseCompilerArgs(args: string[]): ParsedCompilerFlags {
  const positionals: string[] = [];
  let outputTarget: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === '-o' || token === '-d') {
      const next = args[i + 1];
      if (next !== undefined) {
        if (token === '-o') outputTarget = next;
        i += 1;
      }
      continue;
    }
    if (FLAGS_WITH_VALUE.has(token)) {
      if (i + 1 < args.length) {
        i += 1;
      }
      continue;
    }
    if (token.startsWith('-')) {
      if (token.startsWith('-o') && token.length > 2) {
        outputTarget = token.slice(2);
      }
      continue;
    }
    positionals.push(token);
  }

  return { positionals, outputTarget };
}

function findMatchingProjectFile(
  files: VirtualFileEntry[],
  resolvedPath: string,
): VirtualFileEntry | undefined {
  const clean = resolvedPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return (
    files.find((f) => f.path === clean) ??
    files.find((f) => f.path.toLowerCase() === clean.toLowerCase())
  );
}

function inferLanguageFromPath(filePath: string): LanguageId | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.c')) return 'c';
  if (/\.(cpp|cc|cxx)$/i.test(lower)) return 'cpp';
  return null;
}

export function tokenizeVirtualCommand(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];
  if (SHELL_METACHARS.test(trimmed)) {
    throw new Error(
      'Shell operators (;, &&, ||, |, >, <, $, `, subshells) are not permitted in the virtual terminal.',
    );
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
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

  if (quote) throw new Error('Unterminated quote in command.');
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export function resolveVirtualPath(cwd: string, target: string): string {
  const raw = target.trim().replace(/\\/g, '/');
  if (!raw || raw === '.') return cwd;
  if (raw === '/' || raw === '~') return '';
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new Error(`Access outside project workspace is denied: "${target}"`);
  }

  const stack = cwd ? cwd.split('/').filter(Boolean) : [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) {
        throw new Error('Cannot navigate above project root.');
      }
      stack.pop();
      continue;
    }
    const err = validateNodeName(part);
    if (err) throw new Error(err);
    stack.push(part);
  }

  return stack.join('/');
}

function findNodeByVirtualPath(
  nodes: FileSystemNode[],
  relPath: string,
): FileSystemNode | undefined {
  if (!relPath) return undefined;
  return nodes.find((n) => getNodePath(nodes, n.id).toLowerCase() === relPath.toLowerCase());
}

function findFolderId(nodes: FileSystemNode[], relPath: string): string | null {
  if (!relPath) return null;
  const node = findNodeByVirtualPath(nodes, relPath);
  return node && node.type === 'folder' ? node.id : null;
}

export async function executeVirtualTerminalCommand(
  rawCommand: string,
  cwd: string,
  ops: VirtualTerminalOps,
): Promise<VirtualTerminalResult> {
  const tokens = tokenizeVirtualCommand(rawCommand);
  if (tokens.length === 0) {
    return { exitCode: 0, stdout: '', stderr: '', cwd };
  }

  const cmd = tokens[0]!;
  const args = tokens.slice(1);

  if (cmd === 'clear') {
    return { exitCode: 0, stdout: '', stderr: '', cwd, clear: true };
  }

  if (cmd === 'help') {
    return {
      exitCode: 0,
      cwd,
      stdout:
        'Supported restricted virtual workspace commands:\n' +
        '  Filesystem : ls, dir, pwd, cd <dir>, mkdir <dir>, touch <file>, cat <file>, rm <path>, clear, help\n' +
        '  Compile    : javac <file.java>, gcc <file.c> [-o out], g++ <file.cpp> [-o out]\n' +
        '  Execute    : java <MainClass | file.java>, ./<out>, python <file.py>, run <file>\n' +
        'All commands operate strictly inside the virtual project workspace.\n',
      stderr: '',
    };
  }

  if (cmd === 'pwd') {
    return { exitCode: 0, stdout: cwd ? `/${cwd}\n` : '/\n', stderr: '', cwd };
  }

  if (cmd === 'cd') {
    const target = args[0] ?? '';
    const nextRel = resolveVirtualPath(cwd, target);
    if (nextRel) {
      const folder = findNodeByVirtualPath(ops.nodes, nextRel);
      if (!folder || folder.type !== 'folder') {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `cd: ${target}: No such directory\n`,
          cwd,
        };
      }
    }
    return { exitCode: 0, stdout: '', stderr: '', cwd: nextRel };
  }

  if (cmd === 'ls' || cmd === 'dir') {
    const targetRel = args[0] ? resolveVirtualPath(cwd, args[0]) : cwd;
    let parentId: string | null = null;
    if (targetRel) {
      const folder = findNodeByVirtualPath(ops.nodes, targetRel);
      if (!folder || folder.type !== 'folder') {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `${cmd}: cannot access '${args[0] ?? '.'}': No such directory\n`,
          cwd,
        };
      }
      parentId = folder.id;
    }

    const children = ops.nodes
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => (n.type === 'folder' ? `${n.name}/` : n.name));

    return {
      exitCode: 0,
      stdout: children.length > 0 ? `${children.join('  ')}\n` : '',
      stderr: '',
      cwd,
    };
  }

  if (cmd === 'mkdir') {
    const names = args.filter((a) => !a.startsWith('-'));
    if (names.length === 0) {
      return { exitCode: 1, stdout: '', stderr: 'mkdir: missing operand\n', cwd };
    }
    for (const arg of names) {
      const rel = resolveVirtualPath(cwd, arg);
      if (!rel) continue;
      const parts = rel.split('/');
      const folderName = parts.pop()!;
      const parentId = findFolderId(ops.nodes, parts.join('/'));
      if (parts.length > 0 && !parentId) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `mkdir: cannot create '${arg}': Parent directory does not exist\n`,
          cwd,
        };
      }
      const res = ops.createNode(ops.projectId, parentId, folderName, 'folder');
      if (!res.ok) {
        return { exitCode: 1, stdout: '', stderr: `mkdir: ${res.error}\n`, cwd };
      }
    }
    return { exitCode: 0, stdout: '', stderr: '', cwd };
  }

  if (cmd === 'touch') {
    if (args.length === 0) {
      return { exitCode: 1, stdout: '', stderr: 'touch: missing file operand\n', cwd };
    }
    for (const arg of args) {
      const rel = resolveVirtualPath(cwd, arg);
      if (!rel) continue;
      if (findNodeByVirtualPath(ops.nodes, rel)) continue;
      const parts = rel.split('/');
      const fileName = parts.pop()!;
      const parentId = findFolderId(ops.nodes, parts.join('/'));
      if (parts.length > 0 && !parentId) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `touch: cannot create '${arg}': Parent directory does not exist\n`,
          cwd,
        };
      }
      const res = ops.createNode(ops.projectId, parentId, fileName, 'file');
      if (!res.ok) {
        return { exitCode: 1, stdout: '', stderr: `touch: ${res.error}\n`, cwd };
      }
    }
    return { exitCode: 0, stdout: '', stderr: '', cwd };
  }

  if (cmd === 'cat') {
    if (args.length === 0) {
      return { exitCode: 1, stdout: '', stderr: 'cat: missing file operand\n', cwd };
    }
    const rel = resolveVirtualPath(cwd, args[0]!);
    const node = findNodeByVirtualPath(ops.nodes, rel);
    if (!node || node.type !== 'file') {
      return { exitCode: 1, stdout: '', stderr: `cat: ${args[0]}: No such file\n`, cwd };
    }
    const text = node.content ?? '';
    return {
      exitCode: 0,
      stdout: text.endsWith('\n') || text === '' ? text : `${text}\n`,
      stderr: '',
      cwd,
    };
  }

  if (cmd === 'rm') {
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) {
      return { exitCode: 1, stdout: '', stderr: 'rm: missing operand\n', cwd };
    }
    for (const target of targets) {
      const rel = resolveVirtualPath(cwd, target);
      if (!rel) {
        return { exitCode: 1, stdout: '', stderr: 'rm: cannot remove project root\n', cwd };
      }
      const node = findNodeByVirtualPath(ops.nodes, rel);
      if (!node) {
        return { exitCode: 1, stdout: '', stderr: `rm: ${target}: No such file or directory\n`, cwd };
      }
      ops.deleteNode(node.id);
    }
    return { exitCode: 0, stdout: '', stderr: '', cwd };
  }

  const projectFiles: VirtualFileEntry[] = ops.nodes
    .filter((n) => n.type === 'file')
    .map((n) => ({
      path: getNodePath(ops.nodes, n.id) || n.name,
      content: n.content ?? '',
    }));

  const cache = getProjectCompiledTargets(ops.projectId);
  const parsed = parseCompilerArgs(args);

  if (cmd === 'run') {
    const target = parsed.positionals[0];
    if (!target) {
      return { exitCode: 1, stdout: '', stderr: 'Usage: run <file>\n', cwd };
    }
    const resolved = resolveVirtualPath(cwd, target);
    const fileMatch = findMatchingProjectFile(projectFiles, resolved);
    if (!fileMatch) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `run: ${target}: No such file or directory\n`,
        cwd,
      };
    }
    const lang = inferLanguageFromPath(fileMatch.path);
    if (!lang) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `run: unsupported source file extension: ${fileMatch.path}\n`,
        cwd,
      };
    }
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd,
      interactiveRun: {
        language: lang,
        entryFile: fileMatch.path,
        label: fileMatch.path,
      },
    };
  }

  // Handle ./binary or compiled executable name
  const normalizedExecArg = resolveVirtualPath(cwd, cmd).toLowerCase();
  const compiledExec = cache.nativeExecutables.get(normalizedExecArg);
  if (compiledExec) {
    const entryExists = findMatchingProjectFile(projectFiles, compiledExec.entryFile);
    if (!entryExists) {
      cache.nativeExecutables.delete(normalizedExecArg);
      return {
        exitCode: 1,
        stdout: '',
        stderr: `${cmd}: source file "${compiledExec.entryFile}" no longer exists.\n`,
        cwd,
      };
    }
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd,
      interactiveRun: {
        language: compiledExec.language,
        entryFile: entryExists.path,
        label: cmd,
      },
    };
  }

  const mapCommandToLanguage = (): LanguageId | null => {
    if (cmd === 'python' || cmd === 'python3') return 'python';
    if (cmd === 'gcc' || cmd === 'clang') return 'c';
    if (cmd === 'g++' || cmd === 'clang++') return 'cpp';
    if (cmd === 'javac' || cmd === 'java') return 'java';
    return null;
  };

  const lang = mapCommandToLanguage();
  if (!lang) {
    return {
      exitCode: 127,
      stdout: '',
      stderr: `Command "${cmd}" is not allowed in the virtual terminal. Type "help" for supported commands.\n`,
      cwd,
    };
  }

  if (lang === 'python') {
    const target = parsed.positionals[0];
    if (!target) {
      return { exitCode: 1, stdout: '', stderr: 'Usage: python <file.py>\n', cwd };
    }
    const resolved = resolveVirtualPath(cwd, target);
    const fileMatch = findMatchingProjectFile(projectFiles, resolved);
    if (!fileMatch) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `${cmd}: can't open file '${target}': No such file or directory\n`,
        cwd,
      };
    }
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd,
      interactiveRun: {
        language: 'python',
        entryFile: fileMatch.path,
        label: fileMatch.path,
      },
    };
  }

  if (cmd === 'javac') {
    const sourceTargets = parsed.positionals;
    if (sourceTargets.length === 0) {
      return { exitCode: 1, stdout: '', stderr: 'javac: no source files specified\n', cwd };
    }
    let primaryMatch: VirtualFileEntry | undefined;
    for (const rawTarget of sourceTargets) {
      const resolved = resolveVirtualPath(cwd, rawTarget);
      const match = findMatchingProjectFile(projectFiles, resolved);
      if (!match) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `javac: file not found: ${resolved}\n`,
          cwd,
        };
      }
      if (!primaryMatch) primaryMatch = match;
    }

    const runner = getBrowserRunner('java');
    const result = await runner.runBatch({
      executionId: generateExecutionId('term_javac'),
      projectId: ops.projectId,
      language: 'java',
      files: projectFiles,
      entryFile: primaryMatch!.path,
      stdin: '',
      compileOnly: true,
    });

    if (result.status !== 'completed') {
      return {
        exitCode: result.exitCode ?? 1,
        stdout: result.stdout,
        stderr: result.compileOutput || result.stderr,
        cwd,
      };
    }

    const detectedClass = extractJavaClassNameFromSource(primaryMatch!);
    cache.javaMainClasses.set(detectedClass.toLowerCase(), primaryMatch!.path);
    const simpleName = detectedClass.includes('.')
      ? detectedClass.slice(detectedClass.lastIndexOf('.') + 1)
      : detectedClass;
    cache.javaMainClasses.set(simpleName.toLowerCase(), primaryMatch!.path);

    return {
      exitCode: 0,
      stdout: `Compiled ${primaryMatch!.path} (${detectedClass}). Run "java ${detectedClass}" or "java ${primaryMatch!.path}" to execute.\n`,
      stderr: result.stderr,
      cwd,
    };
  }

  if (cmd === 'java') {
    const target = parsed.positionals[0];
    if (!target) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: 'Usage: java <MainClass | file.java>\n',
        cwd,
      };
    }

    const resolvedRaw = resolveVirtualPath(cwd, target);
    let matchedEntry: VirtualFileEntry | undefined;

    if (resolvedRaw.toLowerCase().endsWith('.java')) {
      matchedEntry = findMatchingProjectFile(projectFiles, resolvedRaw);
    } else {
      const asJavaPath = findMatchingProjectFile(projectFiles, `${resolvedRaw}.java`);
      if (asJavaPath) {
        matchedEntry = asJavaPath;
      } else {
        const cachedPath = cache.javaMainClasses.get(target.toLowerCase());
        if (cachedPath) {
          matchedEntry = findMatchingProjectFile(projectFiles, cachedPath);
        }
        if (!matchedEntry) {
          const javaFiles = projectFiles.filter((f) => f.path.toLowerCase().endsWith('.java'));
          const cwdPrefix = cwd ? `${cwd.toLowerCase()}/` : '';
          const ordered = [
            ...javaFiles.filter((f) => f.path.toLowerCase().startsWith(cwdPrefix)),
            ...javaFiles.filter((f) => !f.path.toLowerCase().startsWith(cwdPrefix)),
          ];
          matchedEntry =
            ordered.find((f) => extractJavaClassNameFromSource(f) === target) ??
            ordered.find(
              (f) => extractJavaClassNameFromSource(f).toLowerCase() === target.toLowerCase(),
            );
        }
      }
    }

    if (!matchedEntry) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Error: Could not find or load main class ${target}\n(Tip: pass a .java path relative to /${cwd} or compile first with "javac <file>.java")\n`,
        cwd,
      };
    }

    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      cwd,
      interactiveRun: {
        language: 'java',
        entryFile: matchedEntry.path,
        label: matchedEntry.path,
      },
    };
  }

  // gcc / clang / g++ / clang++
  if (parsed.positionals.length === 0) {
    return { exitCode: 1, stdout: '', stderr: `${cmd}: no input files\n`, cwd };
  }

  const matchedSources: VirtualFileEntry[] = [];
  for (const rawTarget of parsed.positionals) {
    const resolved = resolveVirtualPath(cwd, rawTarget);
    const match = findMatchingProjectFile(projectFiles, resolved);
    if (!match) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `${cmd}: ${rawTarget}: No such file or directory\n`,
        cwd,
      };
    }
    matchedSources.push(match);
  }

  const entrySource =
    matchedSources.find((f) => /\b(?:int|void)\s+main\s*\(/.test(f.content)) ??
    matchedSources[0]!;

  const runner = getBrowserRunner(lang);
  const compileResult = await runner.runBatch({
    executionId: generateExecutionId(`term_${cmd}`),
    projectId: ops.projectId,
    language: lang,
    files: projectFiles,
    entryFile: entrySource.path,
    stdin: '',
    compileOnly: true,
  });

  if (compileResult.status !== 'completed') {
    return {
      exitCode: compileResult.exitCode ?? 1,
      stdout: compileResult.stdout,
      stderr: compileResult.compileOutput || compileResult.stderr,
      cwd,
    };
  }

  const outArg = parsed.outputTarget || 'a.out';
  const outRel = resolveVirtualPath(cwd, outArg).toLowerCase();
  cache.nativeExecutables.set(outRel, {
    language: lang as 'c' | 'cpp',
    entryFile: entrySource.path,
  });

  return {
    exitCode: 0,
    stdout: `Compiled ${entrySource.path} -> ./${outArg} (run "./${outArg}" to execute)\n`,
    stderr: compileResult.stderr,
    cwd,
  };
}
