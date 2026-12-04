import type { VirtualFileEntry } from './types';

let seqCounter = 0;

export function generateExecutionId(prefix = 'exec'): string {
  seqCounter += 1;
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${seqCounter}_${randomPart}`;
}

/**
 * Deterministic lightweight hash of virtual files + optional entryFile.
 * Used to tag executions and verify source freshness without deep cloning.
 */
export function computeSourceVersion(
  files: VirtualFileEntry[],
  entryFile?: string,
): string {
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  let hash = 2166136261;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };
  if (entryFile) {
    feed(`entry:${entryFile}\0`);
  }
  for (const f of sorted) {
    feed(f.path);
    feed('\0');
    feed(f.content);
    feed('\0');
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
