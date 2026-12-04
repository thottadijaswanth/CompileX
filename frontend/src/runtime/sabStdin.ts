const HEADER_BYTES = 8;
export const DEFAULT_STDIN_SAB_BYTES = 64 * 1024 + HEADER_BYTES;

const STATE_IDLE = 0;
const STATE_DATA = 1;
const STATE_EOF = 2;

export function supportsSharedArrayBuffer(): boolean {
  return (
    typeof SharedArrayBuffer !== 'undefined' &&
    typeof Atomics !== 'undefined' &&
    (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated === true)
  );
}

export interface SharedStdinWriter {
  pushInput: (text: string) => void;
  sendEof: () => void;
}

export function createSharedStdinWriter(sab: SharedArrayBuffer): SharedStdinWriter {
  const int32 = new Int32Array(sab);
  const payloadView = new Uint8Array(sab, HEADER_BYTES);
  const encoder = new TextEncoder();
  const pendingQueue: Uint8Array[] = [];

  const flushNext = () => {
    if (pendingQueue.length === 0) return;
    if (Atomics.load(int32, 0) !== STATE_IDLE) {
      // Wait briefly until worker consumes previous chunk
      setTimeout(flushNext, 5);
      return;
    }
    const next = pendingQueue.shift()!;
    const maxChunk = payloadView.byteLength;
    if (next.byteLength > maxChunk) {
      payloadView.set(next.subarray(0, maxChunk));
      pendingQueue.unshift(next.subarray(maxChunk));
      Atomics.store(int32, 1, maxChunk);
    } else {
      payloadView.set(next);
      Atomics.store(int32, 1, next.byteLength);
    }
    Atomics.store(int32, 0, STATE_DATA);
    Atomics.notify(int32, 0, 1);
  };

  return {
    pushInput: (text: string) => {
      const encoded = encoder.encode(text);
      if (encoded.byteLength === 0) return;
      pendingQueue.push(encoded);
      flushNext();
    },
    sendEof: () => {
      const writeEof = () => {
        if (pendingQueue.length > 0 || Atomics.load(int32, 0) !== STATE_IDLE) {
          setTimeout(writeEof, 5);
          return;
        }
        Atomics.store(int32, 1, 0);
        Atomics.store(int32, 0, STATE_EOF);
        Atomics.notify(int32, 0, 1);
      };
      writeEof();
    },
  };
}

export interface StdinByteSource {
  readBytes: (maxBytes: number) => Uint8Array | null;
  readLineText: () => string | null;
}

export function createBufferedStdinSource(stdinText: string): StdinByteSource {
  const encoded = new TextEncoder().encode(stdinText);
  let offset = 0;

  return {
    readBytes: (maxBytes: number) => {
      if (offset >= encoded.byteLength) return null;
      const end = Math.min(encoded.byteLength, offset + maxBytes);
      const slice = encoded.subarray(offset, end);
      offset = end;
      return slice;
    },
    readLineText: () => {
      if (offset >= encoded.byteLength) return null;
      const nlIdx = encoded.indexOf(10, offset);
      const end = nlIdx === -1 ? encoded.byteLength : nlIdx + 1;
      const text = new TextDecoder().decode(encoded.subarray(offset, end));
      offset = end;
      return text;
    },
  };
}

export function createWorkerSabStdinSource(
  sab: SharedArrayBuffer,
  onWaiting?: () => void,
): StdinByteSource {
  const int32 = new Int32Array(sab);
  const payloadView = new Uint8Array(sab, HEADER_BYTES);
  const decoder = new TextDecoder();
  let buffered = new Uint8Array(0);
  let eof = false;

  const fillFromSab = (): boolean => {
    if (eof) return false;
    onWaiting?.();
    Atomics.wait(int32, 0, STATE_IDLE);
    const state = Atomics.load(int32, 0);
    if (state === STATE_EOF) {
      eof = true;
      Atomics.store(int32, 0, STATE_IDLE);
      return false;
    }
    if (state === STATE_DATA) {
      const len = Atomics.load(int32, 1);
      const chunk = payloadView.slice(0, len);
      Atomics.store(int32, 0, STATE_IDLE);
      const merged = new Uint8Array(buffered.byteLength + chunk.byteLength);
      merged.set(buffered, 0);
      merged.set(chunk, buffered.byteLength);
      buffered = merged;
      return true;
    }
    return false;
  };

  return {
    readBytes: (maxBytes: number) => {
      while (buffered.byteLength === 0) {
        if (!fillFromSab()) return null;
      }
      const take = Math.min(maxBytes, buffered.byteLength);
      const out = buffered.slice(0, take);
      buffered = buffered.slice(take);
      return out;
    },
    readLineText: () => {
      while (true) {
        const nlIdx = buffered.indexOf(10);
        if (nlIdx !== -1) {
          const out = decoder.decode(buffered.subarray(0, nlIdx + 1));
          buffered = buffered.slice(nlIdx + 1);
          return out;
        }
        if (!fillFromSab()) {
          if (buffered.byteLength > 0) {
            const out = decoder.decode(buffered);
            buffered = new Uint8Array(0);
            return out;
          }
          return null;
        }
      }
    },
  };
}
