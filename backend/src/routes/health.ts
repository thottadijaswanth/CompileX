import { Router } from 'express';
import type { BackendConfig } from '../config.js';
import type { BatchRunner, InteractiveRunner } from '../types/execution.js';
import { probeToolchainVersion, resolveToolchains } from '../execution/runners/toolchain.js';

export function createHealthRouter(
  config: BackendConfig,
  runners: { interactiveRunner: InteractiveRunner; batchRunner: BatchRunner },
): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const toolchains = resolveToolchains();
    const [gcc, gpp, javac, python] = await Promise.all([
      probeToolchainVersion(toolchains.gcc, ['--version']),
      probeToolchainVersion(toolchains.gpp, ['--version']),
      probeToolchainVersion(toolchains.javac, ['-version']),
      probeToolchainVersion(toolchains.python, ['--version']),
    ]);

    res.json({
      status: 'ok',
      service: 'compilex-backend',
      runnerMode: config.runnerMode,
      interactiveRunner: runners.interactiveRunner.name,
      batchRunner: runners.batchRunner.name,
      productionSafe:
        runners.interactiveRunner.isProductionSafe && runners.batchRunner.isProductionSafe,
      toolchains: {
        c: { available: Boolean(gcc), version: gcc },
        cpp: { available: Boolean(gpp), version: gpp },
        java: { available: Boolean(javac), version: javac },
        python: { available: Boolean(python), version: python },
      },
    });
  });

  return router;
}
