import path from 'node:path';
import { z } from 'zod';
import type { BatchExecutionRequest, ExecutionLimits, SourceFileInput } from '../types/execution.js';

const INVALID_SEGMENT_CHARS = /[<>:"/\\|?*\x00-\x1F]/;

export const ExecuteRequestSchema = z.object({
  language: z.enum(['c', 'cpp', 'java', 'python']),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(260),
        content: z.string().max(512 * 1024),
      }),
    )
    .min(1)
    .max(64),
  entryFile: z.string().min(1).max(260).optional(),
  stdin: z.string().max(256 * 1024).optional(),
  timeoutMs: z.number().int().min(500).max(15000).optional(),
});

export function normalizeAndValidateRelativePath(rawPath: string): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error(`Invalid file path: "${rawPath}"`);
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('\\') || /^[A-Za-z]:/.test(rawPath)) {
    throw new Error(`Absolute paths are not allowed: "${rawPath}"`);
  }

  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) {
    throw new Error('File path cannot be empty.');
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || INVALID_SEGMENT_CHARS.test(seg)) {
      throw new Error(`Unsafe path segment "${seg}" in "${rawPath}"`);
    }
  }

  return segments.join('/');
}

export function resolveInsideWorkspace(workspaceDir: string, relativePath: string): string {
  const safeRel = normalizeAndValidateRelativePath(relativePath);
  const root = path.resolve(workspaceDir);
  const resolved = path.resolve(root, safeRel);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;

  if (resolved !== root && !resolved.startsWith(prefix)) {
    throw new Error(`Path escapes sandbox workspace: "${relativePath}"`);
  }
  return resolved;
}

export function validateExecutionPayload(
  payload: BatchExecutionRequest,
  limits: ExecutionLimits,
): {
  files: SourceFileInput[];
  entryFile?: string;
  timeoutMs: number;
  stdin: string;
} {
  if (payload.files.length === 0) {
    throw new Error('At least one source file is required.');
  }
  if (payload.files.length > limits.maxFiles) {
    throw new Error(`Too many files (max ${limits.maxFiles}).`);
  }

  const seenPaths = new Set<string>();
  const normalizedFiles: SourceFileInput[] = [];
  let totalSourceBytes = 0;

  for (const file of payload.files) {
    const safePath = normalizeAndValidateRelativePath(file.path);
    const key = safePath.toLowerCase();
    if (seenPaths.has(key)) {
      throw new Error(`Duplicate file path "${safePath}".`);
    }
    seenPaths.add(key);

    const byteLen = Buffer.byteLength(file.content, 'utf8');
    totalSourceBytes += byteLen;
    if (totalSourceBytes > limits.maxTotalSourceBytes) {
      throw new Error(`Total source size exceeds ${limits.maxTotalSourceBytes} bytes.`);
    }

    normalizedFiles.push({ path: safePath, content: file.content });
  }

  const stdin = payload.stdin ?? '';
  if (Buffer.byteLength(stdin, 'utf8') > limits.maxStdinBytes) {
    throw new Error(`Standard input exceeds ${limits.maxStdinBytes} bytes.`);
  }

  let safeEntry: string | undefined;
  if (payload.entryFile) {
    safeEntry = normalizeAndValidateRelativePath(payload.entryFile);
  }

  const requestedTimeout = payload.timeoutMs ?? limits.timeoutMs;
  const timeoutMs = Math.max(500, Math.min(15000, requestedTimeout));

  return {
    files: normalizedFiles,
    entryFile: safeEntry,
    timeoutMs,
    stdin,
  };
}
