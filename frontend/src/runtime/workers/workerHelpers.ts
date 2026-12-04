import type { VirtualFileEntry } from '../types';

export function sanitizeVirtualPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const parts = normalized.split('/').filter((seg) => seg && seg !== '.' && seg !== '..');
  if (parts.length === 0) {
    throw new Error(`Invalid virtual file path: "${rawPath}"`);
  }
  return parts.join('/');
}

export function selectEntryFileForLanguage(
  files: VirtualFileEntry[],
  language: 'python' | 'c' | 'cpp' | 'java',
  preferredEntry?: string,
): string | undefined {
  const extMatch = (p: string): boolean => {
    const lower = p.toLowerCase();
    if (language === 'python') return lower.endsWith('.py');
    if (language === 'c') return lower.endsWith('.c');
    if (language === 'cpp') return /\.(cpp|cc|cxx)$/i.test(lower);
    return lower.endsWith('.java');
  };

  const candidates = files.filter((f) => extMatch(f.path));
  if (candidates.length === 0) return undefined;

  if (preferredEntry) {
    const exact = candidates.find(
      (f) => f.path.toLowerCase() === preferredEntry.toLowerCase(),
    );
    if (exact) return exact.path;
  }

  const defaultName =
    language === 'python'
      ? 'main.py'
      : language === 'c'
        ? 'main.c'
        : language === 'cpp'
          ? 'main.cpp'
          : 'Main.java';

  const namedMain = candidates.find(
    (f) => f.path.toLowerCase() === defaultName.toLowerCase(),
  );
  return namedMain ? namedMain.path : candidates[0]!.path;
}
