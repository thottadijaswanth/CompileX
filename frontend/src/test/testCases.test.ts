import { describe, expect, it } from 'vitest';
import type { TestCase } from '../types/ide';
import {
  compareOutputs,
  evaluateTestCaseResponse,
  hasExpectedOutput,
  normalizeOutput,
} from '../utils/testCases';

const baseTc: TestCase = {
  id: 'tc-1',
  projectId: 'p-1',
  name: 'TC1',
  input: '5 10',
  expectedOutput: '15',
  comparisonMode: 'normalized',
  createdAt: 1,
  updatedAt: 1,
};

describe('testCases comparison and evaluation', () => {
  it('normalizes CRLF and trailing whitespace without ignoring real differences', () => {
    expect(normalizeOutput('15 \r\n30  \r\n\r\n')).toBe('15\n30');
    expect(compareOutputs('15  \r\n', '15\n', 'normalized')).toBe(true);
    expect(compareOutputs('15  \r\n', '15\n', 'strict')).toBe(false);
    expect(compareOutputs('15', '16', 'normalized')).toBe(false);
  });

  it('evaluates passed, failed, executed (no expected output), and error statuses', () => {
    expect(
      evaluateTestCaseResponse(
        baseTc,
        {
          status: 'completed',
          stdout: '15\r\n',
          stderr: '',
          compileOutput: '',
          exitCode: 0,
          durationMs: 18,
          truncated: false,
        },
        'normalized',
      ).status,
    ).toBe('passed');

    expect(
      evaluateTestCaseResponse(
        baseTc,
        {
          status: 'completed',
          stdout: '99\n',
          stderr: '',
          compileOutput: '',
          exitCode: 0,
          durationMs: 18,
          truncated: false,
        },
        'normalized',
      ).status,
    ).toBe('failed');

    const noExpected: TestCase = { ...baseTc, expectedOutput: '' };
    expect(hasExpectedOutput(noExpected)).toBe(false);
    expect(
      evaluateTestCaseResponse(
        noExpected,
        {
          status: 'completed',
          stdout: '5\n',
          stderr: '',
          compileOutput: '',
          exitCode: 0,
          durationMs: 12,
          truncated: false,
        },
        'normalized',
      ).status,
    ).toBe('executed');

    expect(
      evaluateTestCaseResponse(
        baseTc,
        {
          status: 'compilation_error',
          stdout: '',
          stderr: 'syntax error',
          compileOutput: 'syntax error',
          exitCode: 1,
          durationMs: 40,
          truncated: false,
        },
        'normalized',
      ).status,
    ).toBe('compilation_error');

    expect(
      evaluateTestCaseResponse(
        baseTc,
        {
          status: 'timeout',
          stdout: '',
          stderr: '',
          compileOutput: '',
          exitCode: null,
          durationMs: 5000,
          truncated: false,
        },
        'normalized',
      ).status,
    ).toBe('timeout');
  });
});
