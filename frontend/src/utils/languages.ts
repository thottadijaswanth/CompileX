import type { LanguageId } from '../types/ide';

export interface LanguageMeta {
  id: LanguageId;
  label: string;
  monacoLanguage: string;
  extensions: string[];
  defaultEntryFile: string;
  badge: string;
}

export const LANGUAGES: Record<LanguageId, LanguageMeta> = {
  c: {
    id: 'c',
    label: 'C',
    monacoLanguage: 'c',
    extensions: ['.c', '.h'],
    defaultEntryFile: 'main.c',
    badge: 'C',
  },
  cpp: {
    id: 'cpp',
    label: 'C++',
    monacoLanguage: 'cpp',
    extensions: ['.cpp', '.cc', '.cxx', '.hpp'],
    defaultEntryFile: 'main.cpp',
    badge: 'C++',
  },
  java: {
    id: 'java',
    label: 'Java',
    monacoLanguage: 'java',
    extensions: ['.java'],
    defaultEntryFile: 'Main.java',
    badge: 'JAVA',
  },
  python: {
    id: 'python',
    label: 'Python',
    monacoLanguage: 'python',
    extensions: ['.py'],
    defaultEntryFile: 'main.py',
    badge: 'PY',
  },
};

export const LANGUAGE_LIST: LanguageMeta[] = [
  LANGUAGES.c,
  LANGUAGES.cpp,
  LANGUAGES.java,
  LANGUAGES.python,
];

export function detectLanguageFromFilename(filename: string): LanguageId | null {
  const lower = filename.toLowerCase().trim();
  const dotIndex = lower.lastIndexOf('.');
  if (dotIndex === -1) return null;
  const ext = lower.slice(dotIndex);

  if (ext === '.c' || ext === '.h') return 'c';
  if (ext === '.cpp' || ext === '.cc' || ext === '.cxx' || ext === '.hpp') return 'cpp';
  if (ext === '.java') return 'java';
  if (ext === '.py') return 'python';
  return null;
}

export function getMonacoLanguage(
  filename: string,
  overrideLanguage?: LanguageId,
  fallbackLanguage: LanguageId = 'python',
): string {
  if (overrideLanguage) {
    return LANGUAGES[overrideLanguage].monacoLanguage;
  }

  const detected = detectLanguageFromFilename(filename);
  if (detected) {
    return LANGUAGES[detected].monacoLanguage;
  }

  const lower = filename.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.txt')) return 'plaintext';

  return LANGUAGES[fallbackLanguage].monacoLanguage;
}

export function resolveEffectiveLanguage(
  filename: string,
  overrideLanguage?: LanguageId,
  fallbackLanguage: LanguageId = 'python',
): LanguageId {
  if (overrideLanguage) return overrideLanguage;
  return detectLanguageFromFilename(filename) ?? fallbackLanguage;
}
