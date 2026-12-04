/* global cheerpjInit, cheerpjRunMain, cheerpOSAddStringFile */
'use strict';

importScripts('https://cjrtnc.leaningtech.com/5.0/loader.js');

const BRIDGE_DIR = '/files/bridge_v1';

let runtimeReady = false;
let bridgeReady = false;
let activeExecutionId = '';
let activeSab = null;
let bufferedBytes = null;
let bufferedPos = 0;
let activeMaxOutputBytes = 262144;
let totalOutputBytes = 0;
let truncated = false;
let captureConsole = false;
let compileLog = '';
let sawUserStderr = false;
let setupFiles = [];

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

function sanitizeRelPath(rawPath) {
  return String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function postTagged(executionId, payload) {
  self.postMessage({ ...payload, executionId });
}

function emitOutput(executionId, channel, text) {
  if (executionId !== activeExecutionId || !text || truncated) return;
  if (channel === 'stderr') {
    sawUserStderr = true;
  }
  const bytes = encoder.encode(text);
  const remaining = activeMaxOutputBytes - totalOutputBytes;
  if (bytes.byteLength > remaining) {
    const partial = decoder.decode(bytes.subarray(0, Math.max(0, remaining)));
    if (partial) {
      postTagged(executionId, { type: channel, data: partial });
    }
    totalOutputBytes = activeMaxOutputBytes;
    truncated = true;
    throw new Error('__COMPILEX_OUTPUT_LIMIT__');
  }
  totalOutputBytes += bytes.byteLength;
  postTagged(executionId, { type: channel, data: text });
}

function readInputChunkFromSource(executionId) {
  if (executionId !== activeExecutionId) return null;
  if (activeSab) {
    const int32 = new Int32Array(activeSab);
    const payload = new Uint8Array(activeSab, 8);
    postTagged(executionId, { type: 'waiting_stdin' });
    Atomics.wait(int32, 0, 0);
    if (executionId !== activeExecutionId) return null;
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
  'import java.lang.reflect.InvocationTargetException;',
  'import java.lang.reflect.Method;',
  'import java.net.URL;',
  'import java.net.URLClassLoader;',
  'import java.nio.charset.StandardCharsets;',
  'import java.nio.file.Files;',
  'import java.nio.file.Path;',
  'import java.nio.file.Paths;',
  'public class CompileXStdioBridge {',
  '  public static native String nativeReadChunk();',
  '  public static native void nativeWriteOut(String s);',
  '  public static native void nativeWriteErr(String s);',
  '  public static native int nativeGetFileCount();',
  '  public static native String nativeGetFilePath(int idx);',
  '  public static native String nativeGetFileContent(int idx);',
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
  '  private static void setupWorkspace(String wsDir) throws Exception {',
  '    Path root = Paths.get(wsDir).normalize();',
  '    Files.createDirectories(root);',
  '    int count = nativeGetFileCount();',
  '    for (int i = 0; i < count; i++) {',
  '      String rel = nativeGetFilePath(i);',
  '      if (rel == null || rel.isEmpty()) continue;',
  '      Path target = root.resolve(rel).normalize();',
  '      if (!target.startsWith(root)) continue;',
  '      Path parent = target.getParent();',
  '      if (parent != null) Files.createDirectories(parent);',
  '      String content = nativeGetFileContent(i);',
  '      Files.writeString(target, content != null ? content : "", StandardCharsets.UTF_8);',
  '    }',
  '  }',
  '  public static void main(String[] args) throws Exception {',
  '    if (args.length >= 2 && "--setup".equals(args[0])) {',
  '      setupWorkspace(args[1]);',
  '      return;',
  '    }',
  '    String outDir = args.length >= 4 && "--run".equals(args[0]) ? args[1] : ".";',
  '    String wsDir = args.length >= 4 && "--run".equals(args[0]) ? args[2] : ".";',
  '    String targetClass = args.length >= 4 && "--run".equals(args[0]) ? args[3] : (args.length > 0 ? args[0] : "Main");',
  '    System.setProperty("user.dir", wsDir);',
  '    System.setOut(new PrintStream(new BridgeOut(false), true, StandardCharsets.UTF_8));',
  '    System.setErr(new PrintStream(new BridgeOut(true), true, StandardCharsets.UTF_8));',
  '    System.setIn(new BridgeIn());',
  '    URL[] urls = new URL[] { new File(outDir).toURI().toURL() };',
  '    try (URLClassLoader loader = new URLClassLoader(urls, CompileXStdioBridge.class.getClassLoader())) {',
  '      Thread.currentThread().setContextClassLoader(loader);',
  '      Class<?> cls = Class.forName(targetClass, true, loader);',
  '      Method m = cls.getMethod("main", String[].class);',
  '      m.setAccessible(true);',
  '      try {',
  '        m.invoke(null, (Object) new String[0]);',
  '      } catch (InvocationTargetException ite) {',
  '        Throwable cause = ite.getCause() != null ? ite.getCause() : ite;',
  '        cause.printStackTrace(System.err);',
  '        throw (cause instanceof Exception) ? (Exception) cause : new RuntimeException(cause);',
  '      }',
  '    }',
  '  }',
  '}',
].join('\n');

async function ensureCheerpJ() {
  if (!runtimeReady) {
    await cheerpjInit({
      version: 25,
      status: 'none',
      natives: {
        async Java_CompileXStdioBridge_nativeReadChunk() {
          return readInputChunkFromSource(activeExecutionId);
        },
        async Java_CompileXStdioBridge_nativeWriteOut(_lib, text) {
          emitOutput(activeExecutionId, 'stdout', String(text));
        },
        async Java_CompileXStdioBridge_nativeWriteErr(_lib, text) {
          emitOutput(activeExecutionId, 'stderr', String(text));
        },
        async Java_CompileXStdioBridge_nativeGetFileCount() {
          return setupFiles.length;
        },
        async Java_CompileXStdioBridge_nativeGetFilePath(_lib, idx) {
          const item = setupFiles[idx];
          return item ? item.relPath : null;
        },
        async Java_CompileXStdioBridge_nativeGetFileContent(_lib, idx) {
          const item = setupFiles[idx];
          return item ? item.content : '';
        },
      },
    });
    runtimeReady = true;
  }

  if (!bridgeReady) {
    const bridgePath = '/str/CompileXStdioBridge.java';
    cheerpOSAddStringFile(bridgePath, BRIDGE_JAVA_SOURCE);
    captureConsole = true;
    compileLog = '';
    const bridgeCode = await cheerpjRunMain(
      'com.sun.tools.javac.Main',
      '',
      '-encoding',
      'UTF-8',
      '-d',
      BRIDGE_DIR,
      bridgePath,
    );
    captureConsole = false;
    if (bridgeCode !== 0) {
      throw new Error(compileLog.trim() || `Bridge compilation failed (exit ${bridgeCode})`);
    }
    bridgeReady = true;
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'run') return;

  const executionId = String(msg.executionId || `java_${Date.now()}`);
  activeExecutionId = executionId;
  activeSab = msg.sab || null;
  bufferedBytes = msg.bufferedStdin ? encoder.encode(msg.bufferedStdin) : null;
  bufferedPos = 0;
  activeMaxOutputBytes = msg.maxOutputBytes || 262144;
  totalOutputBytes = 0;
  truncated = false;
  compileLog = '';
  sawUserStderr = false;

  const cleanFiles = [];
  for (const file of msg.files || []) {
    try {
      const relPath = sanitizeRelPath(file.path);
      if (!relPath) continue;
      cleanFiles.push({ relPath, content: String(file.content ?? '') });
    } catch {
      // Ignore invalid relative paths
    }
  }
  setupFiles = cleanFiles;

  const compileStarted = performance.now();

  try {
    postTagged(executionId, {
      type: 'status',
      status: 'loading_runtime',
      message: 'Loading Java OpenJDK runtime (CheerpJ)...',
    });
    await ensureCheerpJ();

    if (cleanFiles.length === 0) {
      postTagged(executionId, {
        type: 'compile_error',
        output: 'No project files found to compile.\n',
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const execToken = executionId.replace(/[^A-Za-z0-9_-]/g, '_');
    const wsDir = `/files/ws_${execToken}`;
    const outDir = `/files/out_${execToken}`;

    const entryRel = sanitizeRelPath(msg.entryFile || '');
    const entryMatch = entryRel
      ? cleanFiles.find((f) => f.relPath.toLowerCase() === entryRel.toLowerCase())
      : cleanFiles.find((f) => f.relPath.toLowerCase().endsWith('.java'));

    if (!entryMatch) {
      postTagged(executionId, {
        type: 'compile_error',
        output: entryRel
          ? `Java entry file not found: ${entryRel}\n`
          : 'No .java source files found in project.\n',
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    postTagged(executionId, {
      type: 'status',
      status: 'compiling',
      message: `Compiling ${entryMatch.relPath} with javac...`,
    });

    captureConsole = true;
    compileLog = '';
    const setupCode = await cheerpjRunMain(
      'CompileXStdioBridge',
      BRIDGE_DIR,
      '--setup',
      wsDir,
    );
    captureConsole = false;

    if (setupCode !== 0) {
      postTagged(executionId, {
        type: 'compile_error',
        output: compileLog.trim()
          ? `${compileLog.trim()}\n`
          : `Failed to stage workspace files (exit ${setupCode})\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    const entryFullPath = `${wsDir}/${entryMatch.relPath}`;
    const lastSlash = entryMatch.relPath.lastIndexOf('/');
    const entryDir = lastSlash >= 0 ? `${wsDir}/${entryMatch.relPath.slice(0, lastSlash)}` : wsDir;
    const hasPackageDecl = /^\s*package\s+[A-Za-z_][\w.]*\s*;/m.test(entryMatch.content);
    const sourcePath =
      entryDir === wsDir
        ? wsDir
        : hasPackageDecl
          ? `${wsDir}:${entryDir}`
          : `${entryDir}:${wsDir}`;

    captureConsole = true;
    compileLog = '';
    const compileCode = await cheerpjRunMain(
      'com.sun.tools.javac.Main',
      '',
      '-encoding',
      'UTF-8',
      '-sourcepath',
      sourcePath,
      '-d',
      outDir,
      entryFullPath,
    );
    captureConsole = false;

    if (compileCode !== 0) {
      postTagged(executionId, {
        type: 'compile_error',
        output: compileLog.trim() ? `${compileLog.trim()}\n` : `javac exited with code ${compileCode}\n`,
        durationMs: Math.round(performance.now() - compileStarted),
      });
      return;
    }

    if (msg.compileOnly) {
      postTagged(executionId, {
        type: 'stdout',
        data: `Compiled ${entryMatch.relPath} successfully (${msg.mainClass}).\n`,
      });
      postTagged(executionId, {
        type: 'exit',
        status: 'completed',
        exitCode: 0,
        durationMs: Math.round(performance.now() - compileStarted),
        truncated: false,
      });
      return;
    }

    postTagged(executionId, {
      type: 'status',
      status: 'running',
      message: `Running ${msg.mainClass} (${entryMatch.relPath})...`,
    });

    const runStarted = performance.now();
    captureConsole = true;
    compileLog = '';
    const exitCode = await cheerpjRunMain(
      'CompileXStdioBridge',
      BRIDGE_DIR,
      '--run',
      outDir,
      wsDir,
      msg.mainClass,
    );
    captureConsole = false;

    if (exitCode !== 0 && !sawUserStderr && compileLog.trim()) {
      postTagged(executionId, { type: 'stderr', data: `${compileLog.trim()}\n` });
    }

    postTagged(executionId, {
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
      postTagged(executionId, {
        type: 'exit',
        status: 'output_limit_exceeded',
        exitCode: 1,
        durationMs: Math.round(performance.now() - compileStarted),
        truncated: true,
      });
      return;
    }
    postTagged(executionId, { type: 'stderr', data: `Java runtime error: ${message}\n` });
    postTagged(executionId, {
      type: 'exit',
      status: 'runtime_error',
      exitCode: 1,
      durationMs: Math.round(performance.now() - compileStarted),
      truncated,
    });
  }
};
