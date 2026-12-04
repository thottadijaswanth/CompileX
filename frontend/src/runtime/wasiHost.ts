import type { StdinByteSource } from './sabStdin';

export class WasiExitError extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`WASI process exited with code ${code}`);
    this.code = code;
  }
}

export class WasiOutputLimitError extends Error {
  constructor() {
    super('Output size limit exceeded');
  }
}

export interface WasiRunOptions {
  args?: string[];
  stdinSource: StdinByteSource;
  maxOutputBytes: number;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
}

export interface WasiRunResult {
  exitCode: number;
  truncated: boolean;
}

const ERRNO_SUCCESS = 0;
const ERRNO_BADF = 8;
const ERRNO_INVAL = 28;
const ERRNO_NOENT = 44;
const ERRNO_ESPIPE = 70;

export async function runWasiModule(
  wasmBytes: Uint8Array,
  options: WasiRunOptions,
): Promise<WasiRunResult> {
  const compiled = await WebAssembly.compile(Uint8Array.from(wasmBytes));
  const args = options.args ?? ['program.wasm'];
  const encoder = new TextEncoder();
  const stdoutDecoder = new TextDecoder('utf-8', { fatal: false });
  const stderrDecoder = new TextDecoder('utf-8', { fatal: false });

  let instance!: WebAssembly.Instance;
  let totalOutputBytes = 0;
  let truncated = false;

  const getMemory = (): WebAssembly.Memory => {
    return instance.exports.memory as WebAssembly.Memory;
  };

  const writeText = (fd: number, bytes: Uint8Array) => {
    if (truncated) throw new WasiOutputLimitError();
    const remaining = options.maxOutputBytes - totalOutputBytes;
    const slice = bytes.byteLength > remaining ? bytes.subarray(0, Math.max(0, remaining)) : bytes;

    if (slice.byteLength > 0) {
      totalOutputBytes += slice.byteLength;
      if (fd === 1) {
        const text = stdoutDecoder.decode(slice, { stream: true });
        if (text) options.onStdout(text);
      } else {
        const text = stderrDecoder.decode(slice, { stream: true });
        if (text) options.onStderr(text);
      }
    }

    if (bytes.byteLength > remaining) {
      truncated = true;
      throw new WasiOutputLimitError();
    }
  };

  const argBytes = args.map((a) => encoder.encode(`${a}\0`));

  const wasiImports: WebAssembly.Imports = {
    wasi_snapshot_preview1: {
      args_sizes_get: (argcPtr: number, argvBufSizePtr: number) => {
        const view = new DataView(getMemory().buffer);
        view.setUint32(argcPtr, argBytes.length, true);
        const totalSize = argBytes.reduce((sum, b) => sum + b.byteLength, 0);
        view.setUint32(argvBufSizePtr, totalSize, true);
        return ERRNO_SUCCESS;
      },
      args_get: (argvPtr: number, argvBufPtr: number) => {
        const mem = new Uint8Array(getMemory().buffer);
        const view = new DataView(getMemory().buffer);
        let bufOffset = argvBufPtr;
        for (let i = 0; i < argBytes.length; i += 1) {
          view.setUint32(argvPtr + i * 4, bufOffset, true);
          const item = argBytes[i]!;
          mem.set(item, bufOffset);
          bufOffset += item.byteLength;
        }
        return ERRNO_SUCCESS;
      },
      environ_sizes_get: (environCountPtr: number, environBufSizePtr: number) => {
        const view = new DataView(getMemory().buffer);
        view.setUint32(environCountPtr, 0, true);
        view.setUint32(environBufSizePtr, 0, true);
        return ERRNO_SUCCESS;
      },
      environ_get: () => ERRNO_SUCCESS,
      fd_prestat_get: () => ERRNO_BADF,
      fd_prestat_dir_name: () => ERRNO_BADF,
      fd_fdstat_get: (fd: number, statPtr: number) => {
        if (fd !== 0 && fd !== 1 && fd !== 2) return ERRNO_BADF;
        const view = new DataView(getMemory().buffer);
        const mem = new Uint8Array(getMemory().buffer);
        mem.fill(0, statPtr, statPtr + 24);
        // filetype = 2 (character device) for stdio
        view.setUint8(statPtr, 2);
        return ERRNO_SUCCESS;
      },
      fd_fdstat_set_flags: () => ERRNO_SUCCESS,
      fd_close: (fd: number) => (fd <= 2 ? ERRNO_SUCCESS : ERRNO_BADF),
      fd_seek: () => ERRNO_ESPIPE,
      fd_write: (fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number) => {
        if (fd !== 1 && fd !== 2) return ERRNO_BADF;
        const buffer = getMemory().buffer;
        const view = new DataView(buffer);
        const mem = new Uint8Array(buffer);
        let total = 0;
        const chunks: Uint8Array[] = [];

        for (let i = 0; i < iovsLen; i += 1) {
          const ptr = view.getUint32(iovsPtr + i * 8, true);
          const len = view.getUint32(iovsPtr + i * 8 + 4, true);
          if (len > 0) {
            chunks.push(mem.slice(ptr, ptr + len));
            total += len;
          }
        }

        const combined = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        writeText(fd, combined);
        view.setUint32(nwrittenPtr, total, true);
        return ERRNO_SUCCESS;
      },
      fd_read: (fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number) => {
        if (fd !== 0) return ERRNO_BADF;
        const buffer = getMemory().buffer;
        const view = new DataView(buffer);
        const mem = new Uint8Array(buffer);

        let capacity = 0;
        for (let i = 0; i < iovsLen; i += 1) {
          capacity += view.getUint32(iovsPtr + i * 8 + 4, true);
        }

        if (capacity === 0) {
          view.setUint32(nreadPtr, 0, true);
          return ERRNO_SUCCESS;
        }

        const inputBytes = options.stdinSource.readBytes(capacity);
        if (!inputBytes || inputBytes.byteLength === 0) {
          view.setUint32(nreadPtr, 0, true);
          return ERRNO_SUCCESS;
        }

        let srcOffset = 0;
        for (let i = 0; i < iovsLen && srcOffset < inputBytes.byteLength; i += 1) {
          const ptr = view.getUint32(iovsPtr + i * 8, true);
          const len = view.getUint32(iovsPtr + i * 8 + 4, true);
          const copyLen = Math.min(len, inputBytes.byteLength - srcOffset);
          if (copyLen > 0) {
            mem.set(inputBytes.subarray(srcOffset, srcOffset + copyLen), ptr);
            srcOffset += copyLen;
          }
        }

        view.setUint32(nreadPtr, srcOffset, true);
        return ERRNO_SUCCESS;
      },
      clock_time_get: (_clockId: number, _precision: bigint, timePtr: number) => {
        const view = new DataView(getMemory().buffer);
        view.setBigUint64(timePtr, BigInt(Date.now()) * 1000000n, true);
        return ERRNO_SUCCESS;
      },
      random_get: (bufPtr: number, bufLen: number) => {
        const mem = new Uint8Array(getMemory().buffer, bufPtr, bufLen);
        crypto.getRandomValues(mem);
        return ERRNO_SUCCESS;
      },
      path_open: () => ERRNO_NOENT,
      sched_yield: () => ERRNO_SUCCESS,
      poll_oneoff: () => ERRNO_INVAL,
      proc_exit: (code: number) => {
        throw new WasiExitError(code);
      },
    },
  };

  instance = await WebAssembly.instantiate(compiled, wasiImports);

  let exitCode = 0;
  try {
    const start = instance.exports._start;
    if (typeof start !== 'function') {
      throw new Error('Compiled WASM binary has no _start entrypoint.');
    }
    (start as () => void)();
  } catch (err) {
    if (err instanceof WasiExitError) {
      exitCode = err.code;
    } else if (err instanceof WasiOutputLimitError) {
      exitCode = 1;
    } else {
      throw err;
    }
  } finally {
    const tailOut = stdoutDecoder.decode();
    if (tailOut) options.onStdout(tailOut);
    const tailErr = stderrDecoder.decode();
    if (tailErr) options.onStderr(tailErr);
  }

  return { exitCode, truncated };
}
