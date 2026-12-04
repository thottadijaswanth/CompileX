import http from 'node:http';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { attachInteractiveWebSocket } from './websocket/interactiveWs.js';

const config = loadConfig();
const { app, runners } = createApp(config);
const server = http.createServer(app);
attachInteractiveWebSocket(server, config, runners.interactiveRunner);

server.listen(config.port, config.host, () => {
  console.log(
    `CompileX backend listening on http://${config.host}:${config.port} (ws://${config.host}:${config.port}/ws/run, mode=${config.runnerMode})`,
  );
  if (config.runnerMode === 'local-dev-sandbox') {
    console.log(
      'NOTE: local-dev-sandbox is bound to localhost for development testing ONLY. Do not expose publicly.',
    );
  }
});
