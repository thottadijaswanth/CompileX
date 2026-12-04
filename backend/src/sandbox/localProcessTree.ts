import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, type ChildProcess } from 'node:child_process';
import type { SourceFileInput } from '../types/execution.js';
import { resolveInsideWorkspace } from '../security/validation.js';

export async function createRunWorkspace(
  files: SourceFileInput[],
): Promise<string> {
  const baseTmp = path.join(os.tmpdir(), 'compilex-runs');
  await fs.mkdir(baseTmp, { recursive: true });
  const workspaceDir = await fs.mkdtemp(path.join(baseTmp, 'run-'));
  await fs.mkdir(path.join(workspaceDir, '.tmp'), { recursive: true });

  for (const file of files) {
    const dest = resolveInsideWorkspace(workspaceDir, file.path);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, file.content, 'utf8');
  }

  return workspaceDir;
}

export async function cleanupRunWorkspace(workspaceDir: string): Promise<void> {
  try {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup on Windows if a handle takes a few ms to release
    await new Promise((r) => setTimeout(r, 80));
    await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function killProcessTree(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const pid = child.pid;
    if (!pid || child.killed) {
      resolve();
      return;
    }

    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
      return;
    }

    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
      }
    }
    resolve();
  });
}
