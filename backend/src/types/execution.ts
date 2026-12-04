export type LanguageId = 'c' | 'cpp' | 'java' | 'python';

export interface SourceFileInput {
  path: string;
  content: string;
}

export interface ExecutionLimits {
  timeoutMs: number;
  compileTimeoutMs: number;
  maxOutputBytes: number;
  maxFiles: number;
  maxTotalSourceBytes: number;
  maxStdinBytes: number;
}

export type BatchExecutionStatus =
  | 'completed'
  | 'compilation_error'
  | 'runtime_error'
  | 'timeout'
  | 'output_limit_exceeded'
  | 'internal_error';

export interface BatchExecutionRequest {
  language: LanguageId;
  files: SourceFileInput[];
  entryFile?: string;
  stdin?: string;
  timeoutMs?: number;
}

export interface BatchExecutionResult {
  status: BatchExecutionStatus;
  stdout: string;
  stderr: string;
  compileOutput: string;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
}

export interface InteractiveStartRequest {
  language: LanguageId;
  files: SourceFileInput[];
  entryFile?: string;
  timeoutMs?: number;
}

export type InteractiveStatus =
  | 'compiling'
  | 'running'
  | 'completed'
  | 'compilation_error'
  | 'runtime_error'
  | 'timeout'
  | 'stopped'
  | 'output_limit_exceeded'
  | 'internal_error';

export interface InteractiveCallbacks {
  onStatus: (status: InteractiveStatus, message?: string) => void;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onExit: (result: {
    status: InteractiveStatus;
    exitCode: number | null;
    durationMs: number;
    truncated: boolean;
  }) => void;
}

export interface InteractiveSessionHandle {
  sessionId: string;
  writeStdin: (data: string) => void;
  closeStdin: () => void;
  stop: () => Promise<void>;
}

/**
 * Modular interface for interactive execution (Programiz-style streaming stdin/stdout/stderr).
 * Local dev implementations are strictly for local testing; public deployments must back
 * this interface with genuine container/kernel sandbox isolation.
 */
export interface InteractiveRunner {
  readonly name: string;
  readonly isProductionSafe: boolean;
  startSession(
    request: InteractiveStartRequest,
    callbacks: InteractiveCallbacks,
  ): Promise<InteractiveSessionHandle>;
}

/**
 * Modular interface for non-interactive batch execution (Run All custom test cases).
 * Can be backed by a local dev runner, an ARM64-native container sandbox, or Judge0 CE.
 */
export interface BatchRunner {
  readonly name: string;
  readonly isProductionSafe: boolean;
  executeBatch(request: BatchExecutionRequest): Promise<BatchExecutionResult>;
}
