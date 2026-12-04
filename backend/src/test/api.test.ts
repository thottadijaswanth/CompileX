import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { BackendConfig } from '../config.js';

const TEST_CONFIG: BackendConfig = {
  nodeEnv: 'test',
  host: '127.0.0.1',
  port: 4000,
  runnerMode: 'local-dev-sandbox',
  corsOrigins: ['http://localhost:5173'],
  limits: {
    timeoutMs: 4000,
    compileTimeoutMs: 15000,
    maxOutputBytes: 64 * 1024,
    maxFiles: 32,
    maxTotalSourceBytes: 512 * 1024,
    maxStdinBytes: 64 * 1024,
  },
};

describe('Backend HTTP API', () => {
  const { app } = createApp(TEST_CONFIG);

  it('reports health and available toolchains on GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.runnerMode).toBe('local-dev-sandbox');
    expect(res.body.productionSafe).toBe(false);
    expect(res.body.toolchains.c.available).toBe(true);
    expect(res.body.toolchains.cpp.available).toBe(true);
    expect(res.body.toolchains.java.available).toBe(true);
    expect(res.body.toolchains.python.available).toBe(true);
  });

  it('executes valid code via POST /api/execute and rejects path traversal', async () => {
    const okRes = await request(app)
      .post('/api/execute')
      .send({
        language: 'python',
        files: [{ path: 'main.py', content: 'print(int(input()) * 2)' }],
        stdin: '21\n',
      });

    expect(okRes.status).toBe(200);
    expect(okRes.body.status).toBe('completed');
    expect(okRes.body.stdout.trim()).toBe('42');

    const badRes = await request(app)
      .post('/api/execute')
      .send({
        language: 'python',
        files: [{ path: '../evil.py', content: 'print(1)' }],
      });

    expect(badRes.status).toBe(400);
    expect(badRes.body.error).toMatch(/Unsafe path segment/i);
  });
});
