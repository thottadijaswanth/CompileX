import { describe, expect, it } from 'vitest';
import {
  normalizeAndValidateRelativePath,
  resolveInsideWorkspace,
  validateExecutionPayload,
} from '../security/validation.js';
import { loadConfig } from '../config.js';
import type { ExecutionLimits } from '../types/execution.js';

const DEFAULT_LIMITS: ExecutionLimits = {
  timeoutMs: 5000,
  compileTimeoutMs: 15000,
  maxOutputBytes: 64 * 1024,
  maxFiles: 10,
  maxTotalSourceBytes: 100 * 1024,
  maxStdinBytes: 10 * 1024,
};

describe('backend security validation & config guards', () => {
  it('rejects path traversal and absolute paths', () => {
    expect(() => normalizeAndValidateRelativePath('../secret.py')).toThrow();
    expect(() => normalizeAndValidateRelativePath('src/../../etc/passwd')).toThrow();
    expect(() => normalizeAndValidateRelativePath('/etc/passwd')).toThrow();
    expect(() => normalizeAndValidateRelativePath('C:\\Windows\\cmd.exe')).toThrow();
    expect(() => resolveInsideWorkspace('/tmp/run-1', '../outside.txt')).toThrow();
    expect(normalizeAndValidateRelativePath('src/utils/helper.py')).toBe('src/utils/helper.py');
  });

  it('rejects duplicate paths and oversized payloads', () => {
    expect(() =>
      validateExecutionPayload(
        {
          language: 'python',
          files: [
            { path: 'main.py', content: 'print(1)' },
            { path: 'MAIN.PY', content: 'print(2)' },
          ],
        },
        DEFAULT_LIMITS,
      ),
    ).toThrow(/Duplicate/);

    expect(() =>
      validateExecutionPayload(
        {
          language: 'python',
          files: [{ path: 'main.py', content: 'a'.repeat(100 * 1024 + 1) }],
        },
        DEFAULT_LIMITS,
      ),
    ).toThrow(/exceeds/);
  });

  it('refuses to start in production mode with local-dev-sandbox', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevMode = process.env.COMPILEX_RUNNER_MODE;
    try {
      process.env.NODE_ENV = 'production';
      process.env.COMPILEX_RUNNER_MODE = 'local-dev-sandbox';
      expect(() => loadConfig()).toThrow(/Refusing to start in production/);
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevMode === undefined) delete process.env.COMPILEX_RUNNER_MODE;
      else process.env.COMPILEX_RUNNER_MODE = prevMode;
    }
  });
});
