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

export interface BrowserInteractiveCallbacks {
  onStatus: (status: BrowserExecStatus, message?: string) => void;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onWaitingForInput?: () => void;
  onExit: (result: {
    status: BrowserExecStatus;
    exitCode: number | null;
    durationMs: number;
    truncated: boolean;
  }) => void;
}

export interface BrowserInteractiveSession {
  writeStdin: (line: string) => void;
  closeStdin: () => void;
  stop: () => void;
}

export interface BrowserBatchRequest {
  language: LanguageId;
  files: VirtualFileEntry[];
  entryFile?: string;
  stdin: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface BrowserBatchResult {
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
      files: VirtualFileEntry[];
      entryFile?: string;
      timeoutMs?: number;
      maxOutputBytes?: number;
    },
    callbacks: BrowserInteractiveCallbacks,
  ) => BrowserInteractiveSession;
  runBatch: (request: BrowserBatchRequest) => Promise<BrowserBatchResult>;
}
