import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { BackendConfig } from '../config.js';
import {
  executeRestrictedTerminalCommand,
  resolveTerminalPath,
  tokenizeCommandLine,
} from '../terminal/restrictedTerminal.js';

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

describe('Restricted project terminal', () => {
  const { app } = createApp(TEST_CONFIG);

  it('rejects shell metacharacters, unsupported commands, and sandbox escapes', async () => {
    expect(() => tokenizeCommandLine('ls; rm -rf /')).toThrow(/Shell operators/);
    expect(() => tokenizeCommandLine('python main.py && whoami')).toThrow(/Shell operators/);
    expect(() => resolveTerminalPath('', '..')).toThrow(/above project root/);
    expect(() => resolveTerminalPath('src', '../../etc')).toThrow(/above project root/);
    expect(() => resolveTerminalPath('', '/etc/passwd')).toThrow(/outside project workspace/);

    const blockedCmd = await executeRestrictedTerminalCommand(
      {
        command: 'powershell -Command Get-Process',
        cwd: '',
        files: [{ path: 'main.py', content: 'print(1)' }],
        folders: [],
      },
      TEST_CONFIG.limits,
    );
    expect(blockedCmd.exitCode).toBe(127);
    expect(blockedCmd.stderr).toMatch(/not allowed/i);
  });

  it('supports ls, pwd, mkdir, cd, cat, python, and javac/java within the project', async () => {
    const mkdirRes = await executeRestrictedTerminalCommand(
      {
        command: 'mkdir practice',
        cwd: '',
        files: [{ path: 'main.py', content: 'print("ok")' }],
        folders: [],
      },
      TEST_CONFIG.limits,
    );
    expect(mkdirRes.exitCode).toBe(0);
    expect(mkdirRes.createdFolders).toEqual(['practice']);

    const cdRes = await executeRestrictedTerminalCommand(
      {
        command: 'cd practice',
        cwd: '',
        files: [{ path: 'main.py', content: 'print("ok")' }],
        folders: ['practice'],
      },
      TEST_CONFIG.limits,
    );
    expect(cdRes.exitCode).toBe(0);
    expect(cdRes.cwd).toBe('practice');

    const pyRes = await request(app)
      .post('/api/terminal/exec')
      .send({
        command: 'python main.py',
        cwd: '',
        files: [{ path: 'main.py', content: 'print("TERM_OK")' }],
        folders: [],
      });
    expect(pyRes.status).toBe(200);
    expect(pyRes.body.stdout.trim()).toBe('TERM_OK');

    const javaRes = await request(app)
      .post('/api/terminal/exec')
      .send({
        command: 'java Main',
        cwd: '',
        files: [
          {
            path: 'Main.java',
            content: 'public class Main { public static void main(String[] a) { System.out.println("J_OK"); } }',
          },
        ],
        folders: [],
      });
    expect(javaRes.status).toBe(200);
    expect(javaRes.body.stdout.trim()).toBe('J_OK');
  });
});
