import type { FileSystemNode, LanguageId, NodeType } from '../types/ide';
import { getNodePath, validateNodeName } from '../utils/fileTree';
import { getBrowserRunner } from './runnerRegistry';

const SHELL_METACHARS = /[;&|`$<>()\r\n]/;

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

export interface VirtualTerminalResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  cwd: string;
  clear?: boolean;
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
        '  Runtimes   : python [file.py], gcc/clang [file.c], g++/clang++ [file.cpp], javac/java [Main.java]\n' +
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

  const projectFiles = ops.nodes
    .filter((n) => n.type === 'file')
    .map((n) => ({
      path: getNodePath(ops.nodes, n.id) || n.name,
      content: n.content ?? '',
    }));

  const firstNonFlag = args.find((a) => !a.startsWith('-'));
  let entryFile: string | undefined;
  if (firstNonFlag) {
    const resolvedArg = resolveVirtualPath(cwd, firstNonFlag);
    if (lang === 'java' && !resolvedArg.toLowerCase().endsWith('.java')) {
      entryFile = `${resolvedArg}.java`;
    } else {
      entryFile = resolvedArg;
    }
  }

  const runner = getBrowserRunner(lang);
  const result = await runner.runBatch({
    language: lang,
    files: projectFiles,
    entryFile,
    stdin: '',
  });

  if (cmd === 'javac' && result.status === 'completed') {
    return {
      exitCode: 0,
      stdout: 'Java compilation succeeded (run "java Main" to execute).\n',
      stderr: result.stderr,
      cwd,
    };
  }

  return {
    exitCode: result.exitCode ?? (result.status === 'completed' ? 0 : 1),
    stdout: result.stdout,
    stderr: result.compileOutput || result.stderr,
    cwd,
  };
}
