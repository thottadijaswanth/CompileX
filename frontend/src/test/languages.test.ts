import { describe, expect, it } from 'vitest';
import {
  detectLanguageFromFilename,
  getMonacoLanguage,
  resolveEffectiveLanguage,
} from '../utils/languages';

describe('language detection and mapping', () => {
  it('maps supported extensions to CompileX languages', () => {
    expect(detectLanguageFromFilename('main.c')).toBe('c');
    expect(detectLanguageFromFilename('solver.cpp')).toBe('cpp');
    expect(detectLanguageFromFilename('solver.cc')).toBe('cpp');
    expect(detectLanguageFromFilename('solver.cxx')).toBe('cpp');
    expect(detectLanguageFromFilename('Main.java')).toBe('java');
    expect(detectLanguageFromFilename('app.py')).toBe('python');
    expect(detectLanguageFromFilename('notes.txt')).toBeNull();
  });

  it('respects manual language override over extension', () => {
    expect(resolveEffectiveLanguage('snippet.txt', 'cpp', 'python')).toBe('cpp');
    expect(getMonacoLanguage('snippet.txt', 'java', 'python')).toBe('java');
    expect(getMonacoLanguage('README.md', undefined, 'c')).toBe('markdown');
  });
});
