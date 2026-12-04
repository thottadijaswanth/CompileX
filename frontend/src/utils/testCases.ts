import type { TestCase } from '../types/ide';

export type TestCaseResultStatus =
  | 'idle'
  | 'running'
  | 'passed'
  | 'failed'
  | 'executed'
  | 'compilation_error'
  | 'runtime_error'
  | 'timeout'
  | 'output_limit_exceeded'
  | 'error';

export type ComparisonMode = 'normalized' | 'strict';

export interface BatchExecuteResponse {
  status:
    | 'completed'
    | 'compilation_error'
    | 'runtime_error'
    | 'timeout'
    | 'output_limit_exceeded'
    | 'internal_error';
  stdout: string;
  stderr: string;
  compileOutput: string;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
}

export interface TestCaseExecutionResult {
  testCaseId: string;
  status: TestCaseResultStatus;
  actualOutput: string;
  stderr: string;
  durationMs: number | null;
  errorMessage?: string;
}

export function normalizeOutput(text: string): string {
  const unix = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = unix.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}

export function hasExpectedOutput(testCase: Pick<TestCase, 'expectedOutput'>): boolean {
  return typeof testCase.expectedOutput === 'string' && testCase.expectedOutput.trim().length > 0;
}

export function compareOutputs(
  actual: string,
  expected: string,
  mode: ComparisonMode,
): boolean {
  if (mode === 'strict') {
    return actual === expected;
  }
  return normalizeOutput(actual) === normalizeOutput(expected);
}

export function evaluateTestCaseResponse(
  testCase: TestCase,
  response: BatchExecuteResponse,
  mode: ComparisonMode,
): TestCaseExecutionResult {
  if (response.status === 'compilation_error') {
    return {
      testCaseId: testCase.id,
      status: 'compilation_error',
      actualOutput: response.stdout,
      stderr: response.compileOutput || response.stderr,
      durationMs: response.durationMs,
    };
  }

  if (response.status === 'timeout') {
    return {
      testCaseId: testCase.id,
      status: 'timeout',
      actualOutput: response.stdout,
      stderr: response.stderr || 'Time limit exceeded.',
      durationMs: response.durationMs,
    };
  }

  if (response.status === 'output_limit_exceeded') {
    return {
      testCaseId: testCase.id,
      status: 'output_limit_exceeded',
      actualOutput: response.stdout,
      stderr: response.stderr || 'Output size limit exceeded.',
      durationMs: response.durationMs,
    };
  }

  if (response.status === 'runtime_error') {
    return {
      testCaseId: testCase.id,
      status: 'runtime_error',
      actualOutput: response.stdout,
      stderr: response.stderr,
      durationMs: response.durationMs,
    };
  }

  if (response.status === 'internal_error') {
    return {
      testCaseId: testCase.id,
      status: 'error',
      actualOutput: response.stdout,
      stderr: response.stderr,
      durationMs: response.durationMs,
      errorMessage: response.stderr || 'Internal execution error.',
    };
  }

  if (!hasExpectedOutput(testCase)) {
    return {
      testCaseId: testCase.id,
      status: 'executed',
      actualOutput: response.stdout,
      stderr: response.stderr,
      durationMs: response.durationMs,
    };
  }

  const matched = compareOutputs(response.stdout, testCase.expectedOutput ?? '', mode);
  return {
    testCaseId: testCase.id,
    status: matched ? 'passed' : 'failed',
    actualOutput: response.stdout,
    stderr: response.stderr,
    durationMs: response.durationMs,
  };
}
