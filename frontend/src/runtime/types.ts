import type { LanguageId } from '../types/ide';

export interface VirtualFileEntry {
  path: string;
  content: string;
}

export type BrowserExecStatus =
  | 'idle'
  | 'loading_runtime'
  | 'compiling'
  | 'running'
  | 'completed'
  | 'compilation_error'
  | 'runtime_error'
  | 'timeout'
  | 'stopped'
  | 'output_limit_exceeded'
  | 'unsupported'
  | 'error';

export interface ExecutionContextMeta {
  executionId: string;
  projectId: string;
  language: LanguageId;
  entryFile?: string;
  sourceVersion: string;
  origin: 'console' | 'terminal' | 'batch';
}

export interface BrowserInteractiveCallbacks {
  onStatus: (executionId: string, status: BrowserExecStatus, message?: string) => void;
  onStdout: (executionId: string, chunk: string) => void;
  onStderr: (executionId: string, chunk: string) => void;
  onWaitingForInput?: (executionId: string) => void;
  onExit: (result: {
    executionId: string;
    status: BrowserExecStatus;
    exitCode: number | null;
    durationMs: number;
    truncated: boolean;
  }) => void;
}

export interface BrowserInteractiveSession {
  readonly executionId: string;
  readonly projectId: string;
  readonly entryFile?: string;
  writeStdin: (line: string) => void;
  closeStdin: () => void;
  stop: () => void;
}

export interface BrowserBatchRequest {
  executionId?: string;
  projectId?: string;
  language: LanguageId;
  files: VirtualFileEntry[];
  entryFile?: string;
  stdin: string;
  compileOnly?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface BrowserBatchResult {
  executionId: string;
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

export interface BrowserLanguageRunner {
  readonly language: LanguageId;
  readonly runtimeName: string;
  startInteractive: (
    request: {
      executionId?: string;
      projectId?: string;
      files: VirtualFileEntry[];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ) => BrowserInteractiveSession;
  runBatch: (request: BrowserBatchRequest) => Promise<BrowserBatchResult>;
}
