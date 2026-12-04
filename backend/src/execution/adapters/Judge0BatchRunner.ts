import type {
  BatchExecutionRequest,
  BatchExecutionResult,
  BatchRunner,
} from '../../types/execution.js';

/**
 * Modular BatchRunner adapter for self-hosted Judge0 Community Edition.
 * Intended for Run All batch test-case execution when hosted on a verified
 * Judge0-compatible Linux environment (e.g. amd64 Linux or verified ARM64 build).
 */
export class Judge0BatchRunner implements BatchRunner {
  readonly name = 'judge0-ce-batch';
  readonly isProductionSafe = true;

  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async executeBatch(_request: BatchExecutionRequest): Promise<BatchExecutionResult> {
    throw new Error(
      `Judge0BatchRunner (${this.baseUrl}) is configured as a modular adapter and will be wired once Judge0 CE host compatibility is verified and provisioned.`,
    );
  }
}
