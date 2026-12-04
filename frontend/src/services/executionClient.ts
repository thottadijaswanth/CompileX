import type { FileSystemNode, LanguageId } from '../types/ide';
import { getNodePath } from '../utils/fileTree';
export {
  computeSourceVersion,
  generateExecutionId,
} from '../runtime/executionContext';

export interface SourceFilePayload {
  path: string;
  content: string;
}

export type ExecutionStatus =
  | 'idle'
  | 'connecting'
  | 'compiling'
  | 'running'
  | 'completed'
  | 'compilation_error'
  | 'runtime_error'
  | 'timeout'
  | 'stopped'
  | 'output_limit_exceeded'
  | 'internal_error'
  | 'error';

export type WsServerMessage =
  | { type: 'session'; sessionId: string }
  | { type: 'status'; status: ExecutionStatus; message?: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | {
      type: 'exit';
      status: ExecutionStatus;
      exitCode: number | null;
      durationMs: number;
      truncated: boolean;
    }
  | { type: 'error'; message: string };

export function getBackendHttpUrl(): string {
  const configured = import.meta.env.VITE_BACKEND_URL as string | undefined;
  return (configured || 'http://127.0.0.1:4000').replace(/\/+$/, '');
}

export function getBackendWsUrl(): string {
  const configuredWs = import.meta.env.VITE_WS_URL as string | undefined;
  if (configuredWs) return configuredWs;
  const httpUrl = getBackendHttpUrl();
  const wsBase = httpUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  return `${wsBase}/ws/run`;
}

export function buildSourceSnapshot(projectNodes: FileSystemNode[]): SourceFilePayload[] {
  return projectNodes
    .filter((n) => n.type === 'file')
    .map((file) => ({
      path: getNodePath(projectNodes, file.id) || file.name,
      content: file.content ?? '',
    }));
}

export function getEntryFilePath(
  projectNodes: FileSystemNode[],
  activeFileId: string | null,
  language: LanguageId,
): string | undefined {
  if (!activeFileId) return undefined;
  const active = projectNodes.find((n) => n.id === activeFileId && n.type === 'file');
  if (!active) return undefined;
  const relPath = getNodePath(projectNodes, active.id);
  const lower = relPath.toLowerCase();
  if (language === 'python' && lower.endsWith('.py')) return relPath;
  if (language === 'java' && lower.endsWith('.java')) return relPath;
  if (language === 'c' && lower.endsWith('.c')) return relPath;
  if (language === 'cpp' && /\.(cpp|cc|cxx)$/i.test(lower)) return relPath;
  return undefined;
}
