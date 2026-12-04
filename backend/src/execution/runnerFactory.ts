import type { BackendConfig } from '../config.js';
import type { BatchRunner, InteractiveRunner } from '../types/execution.js';
import { LocalBatchRunner } from './LocalBatchRunner.js';
import { LocalInteractiveRunner } from './LocalInteractiveRunner.js';
import { Judge0BatchRunner } from './adapters/Judge0BatchRunner.js';
import { DockerSandboxRunner } from './adapters/DockerSandboxRunner.js';

export interface RunnerPair {
  interactiveRunner: InteractiveRunner;
  batchRunner: BatchRunner;
}

export function createRunners(config: BackendConfig): RunnerPair {
  if (config.runnerMode === 'docker-sandbox') {
    const sandbox = new DockerSandboxRunner();
    return {
      interactiveRunner: sandbox,
      batchRunner: sandbox,
    };
  }

  if (config.runnerMode === 'judge0') {
    if (!config.judge0Url) {
      throw new Error('JUDGE0_URL is required when COMPILEX_RUNNER_MODE=judge0');
    }
    return {
      interactiveRunner: new DockerSandboxRunner(),
      batchRunner: new Judge0BatchRunner(config.judge0Url),
    };
  }

  return {
    interactiveRunner: new LocalInteractiveRunner(config.limits),
    batchRunner: new LocalBatchRunner(config.limits),
  };
}
