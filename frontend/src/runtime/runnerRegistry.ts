import type { LanguageId } from '../types/ide';
import type { BrowserLanguageRunner } from './types';
import { PythonBrowserRunner } from './runners/PythonBrowserRunner';
import { ClangBrowserRunner } from './runners/ClangBrowserRunner';
import { JavaCheerpJRunner } from './runners/JavaCheerpJRunner';

const RUNNERS: Record<LanguageId, BrowserLanguageRunner> = {
  python: new PythonBrowserRunner(),
  c: new ClangBrowserRunner('c'),
  cpp: new ClangBrowserRunner('cpp'),
  java: new JavaCheerpJRunner(),
};

export function getBrowserRunner(language: LanguageId): BrowserLanguageRunner {
  return RUNNERS[language];
}
