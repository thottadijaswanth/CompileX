import type {
  BatchExecutionRequest,
  BatchExecutionResult,
  BatchRunner,
  InteractiveCallbacks,
  InteractiveRunner,
  InteractiveSessionHandle,
  InteractiveStartRequest,
} from '../../types/execution.js';

/**
 * Modular genuine-isolation runner adapter for public cloud deployments
 * (e.g., Linux containers / isolate with --network=none, read-only rootfs,
 * CPU/memory/PID cgroup limits, and non-root user).
 */
export class DockerSandboxRunner implements InteractiveRunner, BatchRunner {
  readonly name = 'container-sandbox';
  readonly isProductionSafe = true;

  async executeBatch(_request: BatchExecutionRequest): Promise<BatchExecutionResult> {
    throw new Error(
      'DockerSandboxRunner is a placeholder for cloud container isolation (Docker/OCI not installed in local dev).',
    );
  }

  async startSession(
    _request: InteractiveStartRequest,
    _callbacks: InteractiveCallbacks,
  ): Promise<InteractiveSessionHandle> {
    throw new Error(
      'DockerSandboxRunner is a placeholder for cloud container isolation (Docker/OCI not installed in local dev).',
    );
  }
}
