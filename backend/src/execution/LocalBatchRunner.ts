import { spawn } from 'node:child_process';
import type {
  BatchExecutionRequest,
  BatchExecutionResult,
  BatchExecutionStatus,
  BatchRunner,
  ExecutionLimits,
} from '../types/execution.js';
import { validateExecutionPayload } from '../security/validation.js';
import {
  cleanupRunWorkspace,
  createRunWorkspace,
  killProcessTree,
} from '../sandbox/localProcessTree.js';
import { resolveToolchains, type ToolchainPaths } from './runners/toolchain.js';
import { prepareProgram } from './runners/prepareProgram.js';

export class LocalBatchRunner implements BatchRunner {
  readonly name = 'local-dev-batch';
  readonly isProductionSafe = false;

  private readonly limits: ExecutionLimits;
  private readonly toolchains: ToolchainPaths;

  constructor(limits: ExecutionLimits, toolchains: ToolchainPaths = resolveToolchains()) {
    this.limits = limits;
    this.toolchains = toolchains;
  }

  async executeBatch(request: BatchExecutionRequest): Promise<BatchExecutionResult> {
    const validated = validateExecutionPayload(request, this.limits);
    const workspaceDir = await createRunWorkspace(validated.files);
    const startedAt = Date.now();

    try {
      const prepared = await prepareProgram(
        workspaceDir,
        request.language,
        validated.files,
        validated.entryFile,
        this.toolchains,
        this.limits,
      );

      if (!prepared.ok) {
        return {
          status: 'compilation_error',
          stdout: '',
          stderr: prepared.compileOutput,
          compileOutput: prepared.compileOutput,
          exitCode: 1,
          durationMs: Date.now() - startedAt,
          truncated: false,
        };
      }

      const runStartedAt = Date.now();
      return await this.runSpawnedProcess(
        prepared.command,
        prepared.args,
        workspaceDir,
        prepared.env,
        validated.stdin,
        validated.timeoutMs,
        runStartedAt,
      );
    } finally {
      await cleanupRunWorkspace(workspaceDir);
    }
  }

  private runSpawnedProcess(
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    stdinData: string,
    timeoutMs: number,
    startedAt: number,
  ): Promise<BatchExecutionResult> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let totalOutputBytes = 0;
      let truncated = false;
      let timedOut = false;
      let settled = false;

      const handleChunk = (target: Buffer[], chunk: Buffer) => {
        if (truncated) return;
        const remaining = this.limits.maxOutputBytes - totalOutputBytes;
        if (chunk.length > remaining) {
          target.push(chunk.subarray(0, Math.max(0, remaining)));
          totalOutputBytes = this.limits.maxOutputBytes;
          truncated = true;
          void killProcessTree(child);
          return;
        }
        target.push(chunk);
        totalOutputBytes += chunk.length;
      };

      child.stdout?.on('data', (chunk: Buffer) => handleChunk(stdoutChunks, chunk));
      child.stderr?.on('data', (chunk: Buffer) => handleChunk(stderrChunks, chunk));

      const timer = setTimeout(() => {
        timedOut = true;
        void killProcessTree(child);
      }, timeoutMs);

      // Ignore EPIPE if child exits before reading stdin
      child.stdin?.on('error', () => undefined);
      if (stdinData.length > 0) {
        child.stdin?.write(stdinData, 'utf8');
      }
      child.stdin?.end();

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          status: 'internal_error',
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: err.message,
          compileOutput: '',
          exitCode: null,
          durationMs: Date.now() - startedAt,
          truncated,
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        let status: BatchExecutionStatus = 'completed';
        if (timedOut) {
          status = 'timeout';
        } else if (truncated) {
          status = 'output_limit_exceeded';
        } else if (code !== 0) {
          status = 'runtime_error';
        }

        resolve({
          status,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          compileOutput: '',
          exitCode: code,
          durationMs: Date.now() - startedAt,
          truncated,
        });
      });
    });
  }
}
