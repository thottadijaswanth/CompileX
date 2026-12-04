import type { ExecutionLimits } from './types/execution.js';

export type RunnerMode = 'local-dev-sandbox' | 'docker-sandbox' | 'judge0';

export interface BackendConfig {
  nodeEnv: string;
  host: string;
  port: number;
  runnerMode: RunnerMode;
  corsOrigins: string[];
  limits: ExecutionLimits;
  judge0Url?: string;
}

export function loadConfig(): BackendConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const runnerMode = (process.env.COMPILEX_RUNNER_MODE as RunnerMode | undefined) ?? 'local-dev-sandbox';

  // Local Windows dev runner must never be bound publicly or run in production mode
  if (nodeEnv === 'production' && runnerMode === 'local-dev-sandbox') {
    throw new Error(
      'Refusing to start in production mode with local-dev-sandbox. Configure genuine container/Judge0 sandbox isolation via COMPILEX_RUNNER_MODE.',
    );
  }

  const host =
    runnerMode === 'local-dev-sandbox'
      ? '127.0.0.1'
      : (process.env.HOST ?? '127.0.0.1');

  const port = Number(process.env.PORT ?? 4000);
  const rawOrigins = process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    host,
    port,
    runnerMode,
    corsOrigins,
    judge0Url: process.env.JUDGE0_URL,
    limits: {
      timeoutMs: Number(process.env.COMPILEX_TIMEOUT_MS ?? 5000),
      compileTimeoutMs: Number(process.env.COMPILEX_COMPILE_TIMEOUT_MS ?? 15000),
      maxOutputBytes: Number(process.env.COMPILEX_MAX_OUTPUT_BYTES ?? 256 * 1024),
      maxFiles: Number(process.env.COMPILEX_MAX_FILES ?? 64),
      maxTotalSourceBytes: Number(process.env.COMPILEX_MAX_SOURCE_BYTES ?? 1024 * 1024),
      maxStdinBytes: Number(process.env.COMPILEX_MAX_STDIN_BYTES ?? 256 * 1024),
    },
  };
}
