import { describe, expect, it } from 'vitest';
import {
  createBufferedStdinSource,
  createSharedStdinWriter,
  createWorkerSabStdinSource,
} from '../runtime/sabStdin';
import {
  detectJavaMainClass,
  resolveJavaExecutionTarget,
} from '../runtime/runners/JavaCheerpJRunner';
import {
  executeVirtualTerminalCommand,
  parseCompilerArgs,
  resolveVirtualPath,
  tokenizeVirtualCommand,
} from '../runtime/virtualTerminal';
import type { FileSystemNode } from '../types/ide';

describe('Browser WASM runtime helpers', () => {
  it('reads lines and chunks from buffered stdin and SharedArrayBuffer', () => {
    const buf = createBufferedStdinSource('Alice\n42\n');
    expect(buf.readLineText()).toBe('Alice\n');
    expect(buf.readLineText()).toBe('42\n');
    expect(buf.readLineText()).toBeNull();

    const sab = new SharedArrayBuffer(1024);
    const writer = createSharedStdinWriter(sab);
    const reader = createWorkerSabStdinSource(sab);

    writer.pushInput('Hello\n');
    expect(reader.readLineText()).toBe('Hello\n');
  });

  it('detects Java main classes including packaged classes and mismatched filenames', () => {
    expect(
      detectJavaMainClass([
        { path: 'Helper.java', content: 'public class Helper {}' },
        {
          path: 'pkg/App.java',
          content: 'package pkg;\npublic class App {\n  public static void main(String[] args) {}\n}',
        },
      ]),
    ).toBe('pkg.App');

    // Exact preferredEntry class detection + no silent fallback when missing
    const mixedFiles = [
      {
        path: 'sample.java',
        content: 'public class sample { public static void main(String[] args) {} }',
      },
      {
        path: 'java/factorial.java',
        content: 'class Factorial {\n  public static void main(String[] args) {}\n}',
      },
    ];
    expect(resolveJavaExecutionTarget(mixedFiles, 'java/factorial.java')).toEqual({
      entryFile: 'java/factorial.java',
      mainClass: 'Factorial',
    });
    expect(resolveJavaExecutionTarget(mixedFiles, 'does_not_exist.java')).toBeNull();
  });

  it('parses compiler flags cleanly without mistaking -o/-d arguments for source files', () => {
    expect(parseCompilerArgs(['-d', 'build/classes', 'java/factorial.java'])).toEqual({
      positionals: ['java/factorial.java'],
      outputTarget: undefined,
    });
    expect(parseCompilerArgs(['-Wall', '-o', 'fact', 'c/factorial.c'])).toEqual({
      positionals: ['c/factorial.c'],
      outputTarget: 'fact',
    });
  });

  it('enforces virtual terminal confinement and rejects missing files without fallback', async () => {
    expect(() => tokenizeVirtualCommand('ls && pwd')).toThrow(/Shell operators/);
    expect(() => resolveVirtualPath('', '..')).toThrow(/above project root/);
    expect(() => resolveVirtualPath('', '/etc/passwd')).toThrow(/denied/);
    expect(resolveVirtualPath('src', 'nested')).toBe('src/nested');
    expect(resolveVirtualPath('src/nested', '..')).toBe('src');

    const nodes: FileSystemNode[] = [
      {
        id: 'f1',
        projectId: 'p1',
        parentId: null,
        name: 'sample.java',
        type: 'file',
        content: 'public class sample { public static void main(String[] a) {} }',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'dir1',
        projectId: 'p1',
        parentId: null,
        name: 'java',
        type: 'folder',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'f2',
        projectId: 'p1',
        parentId: 'dir1',
        name: 'factorial.java',
        type: 'file',
        content: 'class Factorial { public static void main(String[] a) {} }',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const ops = {
      projectId: 'p1',
      nodes,
      createNode: () => ({ ok: false as const, error: 'readonly' }),
      deleteNode: () => undefined,
    };

    const missingJava = await executeVirtualTerminalCommand('java MissingClass', '', ops);
    expect(missingJava.exitCode).toBe(1);
    expect(missingJava.stderr).toMatch(/Could not find or load main class MissingClass/i);

    const exactNestedJava = await executeVirtualTerminalCommand(
      'java factorial.java',
      'java',
      ops,
    );
    expect(exactNestedJava.exitCode).toBe(0);
    expect(exactNestedJava.interactiveRun).toEqual({
      language: 'java',
      entryFile: 'java/factorial.java',
      label: 'java/factorial.java',
    });

    const missingPy = await executeVirtualTerminalCommand('python nope.py', '', ops);
    expect(missingPy.exitCode).toBe(1);
    expect(missingPy.stderr).toMatch(/No such file or directory/i);
  });
});
