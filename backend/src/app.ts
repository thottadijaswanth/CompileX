import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { BackendConfig } from './config.js';
import { createRunners, type RunnerPair } from './execution/runnerFactory.js';
import { createHealthRouter } from './routes/health.js';
import { createExecuteRouter } from './routes/execute.js';
import { createTerminalRouter } from './routes/terminal.js';

export function createApp(config: BackendConfig, customRunners?: RunnerPair) {
  const runners = customRunners ?? createRunners(config);
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'OPTIONS'],
    }),
  );
  app.use(express.json({ limit: '1500kb' }));

  app.use('/api/health', createHealthRouter(config, runners));
  app.use('/api/execute', createExecuteRouter(runners.batchRunner));
  app.use('/api/terminal', createTerminalRouter(config.limits));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return { app, runners };
}
