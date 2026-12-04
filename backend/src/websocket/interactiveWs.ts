import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { BackendConfig } from '../config.js';
import type { InteractiveRunner, InteractiveSessionHandle } from '../types/execution.js';

const WsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    language: z.enum(['c', 'cpp', 'java', 'python']),
    files: z
      .array(
        z.object({
          path: z.string().min(1).max(260),
          content: z.string().max(512 * 1024),
        }),
      )
      .min(1)
      .max(64),
    entryFile: z.string().min(1).max(260).optional(),
    timeoutMs: z.number().int().min(500).max(15000).optional(),
  }),
  z.object({
    type: z.literal('stdin'),
    data: z.string().max(64 * 1024),
  }),
  z.object({
    type: z.literal('eof'),
  }),
  z.object({
    type: z.literal('stop'),
  }),
]);

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isOriginAllowed(req: IncomingMessage, config: BackendConfig): boolean {
  const origin = req.headers.origin;
  if (!origin) {
    return config.nodeEnv !== 'production';
  }
  return config.corsOrigins.includes(origin);
}

export function attachInteractiveWebSocket(
  server: HttpServer,
  config: BackendConfig,
  interactiveRunner: InteractiveRunner,
): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws/run',
    maxPayload: 2 * 1024 * 1024,
  });

  wss.on('connection', (ws, req) => {
    if (!isOriginAllowed(req, config)) {
      sendJson(ws, { type: 'error', message: 'Origin not allowed.' });
      ws.close(1008, 'Origin not allowed');
      return;
    }

    let activeSession: InteractiveSessionHandle | null = null;

    ws.on('message', async (raw) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON message.' });
        return;
      }

      const parsed = WsClientMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        sendJson(ws, {
          type: 'error',
          message: parsed.error.issues[0]?.message ?? 'Invalid WebSocket payload.',
        });
        return;
      }

      const msg = parsed.data;

      if (msg.type === 'start') {
        if (activeSession) {
          await activeSession.stop();
          activeSession = null;
        }

        try {
          const handle = await interactiveRunner.startSession(
            {
              language: msg.language,
              files: msg.files,
              entryFile: msg.entryFile,
              timeoutMs: msg.timeoutMs,
            },
            {
              onStatus: (status, message) => {
                sendJson(ws, { type: 'status', status, message });
              },
              onStdout: (data) => {
                sendJson(ws, { type: 'stdout', data });
              },
              onStderr: (data) => {
                sendJson(ws, { type: 'stderr', data });
              },
              onExit: (result) => {
                if (activeSession?.sessionId === handle.sessionId) {
                  activeSession = null;
                }
                sendJson(ws, {
                  type: 'exit',
                  status: result.status,
                  exitCode: result.exitCode,
                  durationMs: result.durationMs,
                  truncated: result.truncated,
                });
              },
            },
          );
          activeSession = handle;
          sendJson(ws, { type: 'session', sessionId: handle.sessionId });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to start session.';
          sendJson(ws, { type: 'error', message });
        }
        return;
      }

      if (msg.type === 'stdin') {
        if (!activeSession) {
          sendJson(ws, { type: 'error', message: 'No active execution session.' });
          return;
        }
        activeSession.writeStdin(msg.data);
        return;
      }

      if (msg.type === 'eof') {
        activeSession?.closeStdin();
        return;
      }

      if (msg.type === 'stop') {
        if (activeSession) {
          await activeSession.stop();
        }
      }
    });

    ws.on('close', () => {
      if (activeSession) {
        void activeSession.stop();
        activeSession = null;
      }
    });
  });

  return wss;
}
