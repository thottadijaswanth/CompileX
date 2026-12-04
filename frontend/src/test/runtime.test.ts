import { describe, expect, it } from 'vitest';
import {
  createBufferedStdinSource,
  createSharedStdinWriter,
  createWorkerSabStdinSource,
} from '../runtime/sabStdin';
import { detectJavaMainClass } from '../runtime/runners/JavaCheerpJRunner';
import {
  resolveVirtualPath,
  tokenizeVirtualCommand,
} from '../runtime/virtualTerminal';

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

  it('detects Java main classes including packaged classes', () => {
    expect(
      detectJavaMainClass([
        { path: 'Helper.java', content: 'public class Helper {}' },
        {
          path: 'pkg/App.java',
          content: 'package pkg;\npublic class App {\n  public static void main(String[] args) {}\n}',
        },
      ]),
    ).toBe('pkg.App');
  });

  it('enforces virtual terminal confinement and rejects shell operators', () => {
    expect(() => tokenizeVirtualCommand('ls && pwd')).toThrow(/Shell operators/);
    expect(() => resolveVirtualPath('', '..')).toThrow(/above project root/);
    expect(() => resolveVirtualPath('', '/etc/passwd')).toThrow(/denied/);
    expect(resolveVirtualPath('src', 'nested')).toBe('src/nested');
    expect(resolveVirtualPath('src/nested', '..')).toBe('src');
  });
});
