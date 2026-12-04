/* global cheerpjInit, cheerpjRunMain, cheerpOSAddStringFile */
'use strict';

importScripts('https://cjrtnc.leaningtech.com/5.0/loader.js');

let runtimeReady = false;
let activeSab = null;
let bufferedBytes = null;
let bufferedPos = 0;
let activeMaxOutputBytes = 262144;
let totalOutputBytes = 0;
let truncated = false;
let captureConsole = false;
let compileLog = '';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

const origLog = console.log;
const origErr = console.error;

console.log = (...args) => {
  const line = args.map(String).join(' ');
  if (captureConsole) {
    compileLog += line + '\n';
  }
  origLog.apply(console, args);
};

console.error = (...args) => {
  const line = args.map(String).join(' ');
  if (captureConsole) {
    compileLog += line + '\n';
  }
  origErr.apply(console, args);
};

function emitOutput(channel, text) {
  if (!text || truncated) return;
  const bytes = encoder.encode(text);
  const remaining = activeMaxOutputBytes - totalOutputBytes;
  if (bytes.byteLength > remaining) {
    const partial = decoder.decode(bytes.subarray(0, Math.max(0, remaining)));
    if (partial) {
      self.postMessage({ type: channel, data: partial });
    }
    totalOutputBytes = activeMaxOutputBytes;
    truncated = true;
    throw new Error('__COMPILEX_OUTPUT_LIMIT__');
  }
  totalOutputBytes += bytes.byteLength;
  self.postMessage({ type: channel, data: text });
}

function readInputChunkFromSource() {
  if (activeSab) {
    const int32 = new Int32Array(activeSab);
    const payload = new Uint8Array(activeSab, 8);
    self.postMessage({ type: 'waiting_stdin' });
    Atomics.wait(int32, 0, 0);
    const state = Atomics.load(int32, 0);
    if (state === 2) {
      Atomics.store(int32, 0, 0);
      return null;
    }
    const len = Atomics.load(int32, 1);
    const slice = payload.slice(0, len);
    Atomics.store(int32, 0, 0);
    return decoder.decode(slice);
  }

  if (!bufferedBytes || bufferedPos >= bufferedBytes.byteLength) {
    return null;
  }
  const rest = decoder.decode(bufferedBytes.subarray(bufferedPos));
  bufferedPos = bufferedBytes.byteLength;
  return rest;
}

const BRIDGE_JAVA_SOURCE = [
  'import java.io.*;',
  'import java.lang.reflect.Method;',
  'import java.nio.charset.StandardCharsets;',
  'public class CompileXStdioBridge {',
  '  public static native String nativeReadChunk();',
  '  public static native void nativeWriteOut(String s);',
  '  public static native void nativeWriteErr(String s);',
  '  static class BridgeOut extends OutputStream {',
  '    private final boolean err;',
  '    BridgeOut(boolean err) { this.err = err; }',
  '    public void write(int b) { write(new byte[]{(byte)b}, 0, 1); }',
  '    public void write(byte[] b, int off, int len) {',
  '      if (len <= 0) return;',
  '      String s = new String(b, off, len, StandardCharsets.UTF_8);',
  '      if (err) nativeWriteErr(s); else nativeWriteOut(s);',
  '    }',
  '  }',
  '  static class BridgeIn extends InputStream {',
  '    private byte[] buf = new byte[0];',
  '    private int pos = 0;',
  '    public int read() {',
  '      byte[] one = new byte[1];',
  '      int n = read(one, 0, 1);',
  '      return n == -1 ? -1 : (one[0] & 0xFF);',
  '    }',
  '    public int read(byte[] b, int off, int len) {',
  '      if (len == 0) return 0;',
  '      while (pos >= buf.length) {',
  '        String chunk = nativeReadChunk();',
  '        if (chunk == null) return -1;',
  '        buf = chunk.getBytes(StandardCharsets.UTF_8);',
  '        pos = 0;',
  '      }',
  '      int n = Math.min(len, buf.length - pos);',
  '      System.arraycopy(buf, pos, b, off, n);',
  '      pos += n;',
  '      return n;',
  '    }',
  '  }',
  '  public static void main(String[] args) throws Exception {',
  '    String targetClass = args.length > 0 ? args[0] : "Main";',
  '    System.setOut(new PrintStream(new BridgeOut(false), true, StandardCharsets.UTF_8));',
  '    System.setErr(new PrintStream(new BridgeOut(true), true, StandardCharsets.UTF_8));',
  '    System.setIn(new BridgeIn());',
  '    Class<?> cls = Class.forName(targetClass);',
  '    Method m = cls.getMethod("main", String[].class);',
  '    m.invoke(null, (Object) new String[0]);',
  '  }',
  '}',
].join('\n');

async function ensureCheerpJ() {
  if (runtimeReady) return;
  await cheerpjInit({
    version: 25,
    status: 'none',
    natives: {
      async Java_CompileXStdioBridge_nativeReadChunk() {
        return readInputChunkFromSource();
      },
      async Java_CompileXStdioBridge_nativeWriteOut(_lib, text) {
        emitOutput('stdout', String(text));
      },
      async Java_CompileXStdioBridge_nativeWriteErr(_lib, text) {
        emitOutput('stderr', String(text));
      },
    },
  });
  runtimeReady = true;
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'run') return;

  activeSab = msg.sab || null;
  bufferedBytes = msg.bufferedStdin ? encoder.encode(msg.bufferedStdin) : null;
  bufferedPos = 0;
  activeMaxOutputBytes = msg.maxOutputBytes || 262144;
  totalOutputBytes = 0;
  truncated = false;
  compileLog = '';

  const compileStarted = performance.now();

  try {
    self.postMessage({
      type: 'status',
      status: 'loading_runtime',
      message: 'Loading Java OpenJDK runtime (CheerpJ)...',
    });
    await ensureCheerpJ();

    self.postMessage({
      type: 'status',
      status: 'compiling',
      message: 'Compiling Java with javac...',
    });

    const outDir = `/files/run_${Date.now()}`;
    const bridgePath = '/str/CompileXStdioBridge.java';
    cheerpOSAddStringFile(bridgePath, BRIDGE_JAVA_SOURCE);

    const javaPaths = [bridgePath];
    for (const file of msg.files) {
      const cleanRel = String(file.path).replace(/\\/g, '/').replace(/^\/+/, '');
      if (!cleanRel.toLowerCase().endsWith('.java')) continue;
      const mountPath = `/str/${cleanRel}`;
      cheerpOSAddStringFile(mountPath, file.content);
      javaPaths.push(mountPath);
    }

    if (javaPaths.length <= 1) {
      self.postMessage({
        type: 'compile_error',
        output: 'No .java source files found in project.\n',
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    captureConsole = true;
    const compileCode = await cheerpjRunMain(
      'com.sun.tools.javac.Main',
      '',
      '-encoding',
      'UTF-8',
      '-d',
      outDir,
      ...javaPaths,
    );
    captureConsole = false;

    if (compileCode !== 0) {
      self.postMessage({
        type: 'compile_error',
        output: compileLog.trim() ? `${compileLog.trim()}\n` : `javac exited with code ${compileCode}\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    self.postMessage({
      type: 'status',
      status: 'running',
      message: `Running ${msg.mainClass}...`,
    });

    const runStarted = performance.now();
    captureConsole = true;
    compileLog = '';
    const exitCode = await cheerpjRunMain('CompileXStdioBridge', outDir, msg.mainClass);
    captureConsole = false;

    if (exitCode !== 0 && compileLog.trim()) {
      self.postMessage({ type: 'stderr', data: `${compileLog.trim()}\n` });
    }

    self.postMessage({
      type: 'exit',
      status: truncated ? 'output_limit_exceeded' : exitCode === 0 ? 'completed' : 'runtime_error',
      exitCode,
      durationMs: Math.round(performance.now() - runStarted),
      truncated,
    });
  } catch (err) {
    captureConsole = false;
    const message = err instanceof Error ? err.message : String(err);
    if (truncated || message.includes('__COMPILEX_OUTPUT_LIMIT__')) {
      self.postMessage({
        type: 'exit',
        status: 'output_limit_exceeded',
        exitCode: 1,
        durationMs: Math.round(performance.now() - compileStarted),
        truncated: true,
      });
      return;
    }
    self.postMessage({ type: 'stderr', data: `Java runtime error: ${message}\n` });
    self.postMessage({
      type: 'exit',
      status: 'runtime_error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - compileStarted),
      truncated,
    });
  }
};
