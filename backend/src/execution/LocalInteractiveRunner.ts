import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type {
  ExecutionLimits,
  InteractiveCallbacks,
  InteractiveRunner,
  InteractiveSessionHandle,
  InteractiveStartRequest,
  InteractiveStatus,
} from '../types/execution.js';
import { validateExecutionPayload } from '../security/validation.js';
import {
  cleanupRunWorkspace,
  createRunWorkspace,
  killProcessTree,
} from '../sandbox/localProcessTree.js';
import { resolveToolchains, type ToolchainPaths } from './runners/toolchain.js';
import { prepareProgram } from './runners/prepareProgram.js';

export class LocalInteractiveRunner implements InteractiveRunner {
  readonly name = 'local-dev-interactive';
  readonly isProductionSafe = false;

  private readonly limits: ExecutionLimits;
  private readonly toolchains: ToolchainPaths;

  constructor(limits: ExecutionLimits, toolchains: ToolchainPaths = resolveToolchains()) {
    this.limits = limits;
    this.toolchains = toolchains;
  }

  async startSession(
    request: InteractiveStartRequest,
    callbacks: InteractiveCallbacks,
  ): Promise<InteractiveSessionHandle> {
    const sessionId = crypto.randomUUID();
    const validated = validateExecutionPayload(request, this.limits);
    const workspaceDir = await createRunWorkspace(validated.files);

    let child: ChildProcess | null = null;
    let stopped = false;
    let timedOut = false;
    let truncated = false;
    let finished = false;
    let totalOutputBytes = 0;
    let runTimer: NodeJS.Timeout | null = null;

    const cleanupOnce = async () => {
      await cleanupRunWorkspace(workspaceDir);
    };

    const finishSession = (
      status: InteractiveStatus,
      exitCode: number | null,
      startedAt: number,
    ) => {
      if (finished) return;
      finished = true;
      if (runTimer) clearTimeout(runTimer);
      void cleanupOnce().finally(() => {
        callbacks.onExit({
          status,
          exitCode,
          durationMs: Date.now() - startedAt,
          truncated,
        });
      });
    };

    const stop = async () => {
      if (finished || stopped) return;
      stopped = true;
      if (runTimer) clearTimeout(runTimer);
      if (child) {
        await killProcessTree(child);
      } else {
        finishSession('stopped', null, Date.now());
      }
    };

    const handle: InteractiveSessionHandle = {
      sessionId,
      writeStdin: (data: string) => {
        if (finished || stopped || !child?.stdin || child.stdin.destroyed) return;
        if (Buffer.byteLength(data, 'utf8') > this.limits.maxStdinBytes) return;
        try {
          child.stdin.write(data, 'utf8');
        } catch {
          // Ignore write to closed pipe
        }
      },
      closeStdin: () => {
        if (!child?.stdin || child.stdin.destroyed) return;
        try {
          child.stdin.end();
        } catch {
          // Ignore
        }
      },
      stop,
    };

    // Start compilation & execution asynchronously while returning handle immediately
    void (async () => {
      const compileStartedAt = Date.now();
      try {
        if (request.language !== 'python') {
          callbacks.onStatus('compiling', `Compiling ${request.language.toUpperCase()}...`);
        }

        const prepared = await prepareProgram(
          workspaceDir,
          request.language,
          validated.files,
          validated.entryFile,
          this.toolchains,
          this.limits,
        );

        if (stopped) {
          finishSession('stopped', null, compileStartedAt);
          return;
        }

        if (!prepared.ok) {
          callbacks.onStderr(prepared.compileOutput);
          callbacks.onStatus('compilation_error', 'Compilation failed.');
          finishSession('compilation_error', 1, compileStartedAt);
          return;
        }

        const runStartedAt = Date.now();
        callbacks.onStatus('running', 'Program running');

        child = spawn(prepared.command, prepared.args, {
          cwd: workspaceDir,
          env: prepared.env,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          detached: process.platform !== 'win32',
        });

        child.stdin?.on('error', () => undefined);

        const emitChunk = (isStderr: boolean, chunk: Buffer) => {
          if (truncated || finished) return;
          const remaining = this.limits.maxOutputBytes - totalOutputBytes;
          if (chunk.length > remaining) {
            const slice = chunk.subarray(0, Math.max(0, remaining)).toString('utf8');
            if (slice) {
              if (isStderr) callbacks.onStderr(slice);
              else callbacks.onStdout(slice);
            }
            totalOutputBytes = this.limits.maxOutputBytes;
            truncated = true;
            if (child) void killProcessTree(child);
            return;
          }
          totalOutputBytes += chunk.length;
          const text = chunk.toString('utf8');
          if (isStderr) callbacks.onStderr(text);
          else callbacks.onStdout(text);
        };

        child.stdout?.on('data', (chunk: Buffer) => emitChunk(false, chunk));
        child.stderr?.on('data', (chunk: Buffer) => emitChunk(true, chunk));

        runTimer = setTimeout(() => {
          timedOut = true;
          if (child) void killProcessTree(child);
        }, validated.timeoutMs);

        child.on('error', (err) => {
          callbacks.onStderr(`Execution error: ${err.message}\n`);
          finishSession('internal_error', null, runStartedAt);
        });

        child.on('close', (code) => {
          let finalStatus: InteractiveStatus = 'completed';
          if (stopped) finalStatus = 'stopped';
          else if (timedOut) finalStatus = 'timeout';
          else if (truncated) finalStatus = 'output_limit_exceeded';
          else if (code !== 0) finalStatus = 'runtime_error';

          finishSession(finalStatus, code, runStartedAt);
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected execution failure.';
        callbacks.onStderr(`${message}\n`);
        finishSession('internal_error', null, compileStartedAt);
      }
    })();

    return handle;
  }
}
