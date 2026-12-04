import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import type { BackendConfig } from '../config.js';
import { attachInteractiveWebSocket } from '../websocket/interactiveWs.js';

const TEST_CONFIG: BackendConfig = {
  nodeEnv: 'test',
  host: '127.0.0.1',
  port: 0,
  runnerMode: 'local-dev-sandbox',
  corsOrigins: ['http://localhost:5173'],
  limits: {
    timeoutMs: 5000,
    compileTimeoutMs: 15000,
    maxOutputBytes: 64 * 1024,
    maxFiles: 32,
    maxTotalSourceBytes: 512 * 1024,
    maxStdinBytes: 64 * 1024,
  },
};

describe('Interactive WebSocket (/ws/run)', () => {
  let server: http.Server;
  let wsUrl: string;

  beforeAll(async () => {
    const { app, runners } = createApp(TEST_CONFIG);
    server = http.createServer(app);
    attachInteractiveWebSocket(server, TEST_CONFIG, runners.interactiveRunner);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        wsUrl = `ws://127.0.0.1:${addr.port}/ws/run`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('streams output and handles multiple interactive stdin inputs over WebSocket', async () => {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    let stdout = '';
    let sentA = false;
    let sentB = false;

    const exitMsg = await new Promise<{ status: string; exitCode: number | null }>((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as {
          type: string;
          data?: string;
          status?: string;
          exitCode?: number | null;
        };
        if (msg.type === 'stdout' && msg.data) {
          stdout += msg.data;
          if (!sentA && stdout.includes('First:')) {
            sentA = true;
            ws.send(JSON.stringify({ type: 'stdin', data: '12\n' }));
          } else if (!sentB && stdout.includes('Second:')) {
            sentB = true;
            ws.send(JSON.stringify({ type: 'stdin', data: '30\n' }));
          }
        } else if (msg.type === 'exit') {
          resolve({ status: msg.status ?? 'unknown', exitCode: msg.exitCode ?? null });
        }
      });

      ws.send(
        JSON.stringify({
          type: 'start',
          language: 'python',
          files: [
            {
              path: 'main.py',
              content: 'a = int(input("First: "))\nb = int(input("Second: "))\nprint("SUM=" + str(a + b))',
            },
          ],
        }),
      );
    });

    ws.close();
    expect(exitMsg.status).toBe('completed');
    expect(exitMsg.exitCode).toBe(0);
    expect(stdout).toContain('SUM=42');
  });

  it('stops a running program on stop message over WebSocket', async () => {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const exitMsg = await new Promise<{ status: string }>((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as {
          type: string;
          data?: string;
          status?: string;
        };
        if (msg.type === 'stdout' && msg.data?.includes('READY')) {
          ws.send(JSON.stringify({ type: 'stop' }));
        } else if (msg.type === 'exit') {
          resolve({ status: msg.status ?? 'unknown' });
        }
      });

      ws.send(
        JSON.stringify({
          type: 'start',
          language: 'python',
          files: [{ path: 'main.py', content: 'input("READY\\n")' }],
        }),
      );
    });

    ws.close();
    expect(exitMsg.status).toBe('stopped');
  });
});
