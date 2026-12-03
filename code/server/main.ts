import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { AnalysisEngine } from './engine';
import { verifyModel } from './model';

function port(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  if (!/^\d{1,5}$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) throw new Error('Invalid ' + key);
  return Number(raw);
}

const listenPort = port('PORT', 18765);
const model = process.env.KATAGO_MODEL ?? '/models/model.bin.gz';
const engine: AnalysisEngine = new AnalysisEngine({
  executable: process.env.KATAGO_BIN ?? '/opt/katago/katago',
  args: ['analysis', '-config', fileURLToPath(new URL('../server/analysis.cfg', import.meta.url)),
    '-model', model, '-quit-without-waiting'],
  log: (event, detail) => app.log.info({ engine: detail }, event),
});
const app = createApp({ engine, logger: true, publicPort: port('PUBLIC_PORT', listenPort),
  ...(process.env.GAME_DB_PATH ? { gameDbPath: process.env.GAME_DB_PATH } : {}),
  staticRoot: fileURLToPath(new URL('../dist', import.meta.url)) });

try {
  await app.listen({ host: process.env.LISTEN_HOST ?? '127.0.0.1', port: listenPort });
} catch {
  app.log.error('Unable to start local HTTP server');
  process.exit(1);
}

const shutdown = new AbortController();
function stop(): void {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  void app.close().catch(() => { process.exitCode = 1; });
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// Verify the local, read-only model before invoking the model parser. The Web
// UI stays online even if this check fails; fix the mount and restart the app.
try {
  await verifyModel(model, process.env.KATAGO_MODEL_SHA256, shutdown.signal);
  let humanModel = process.env.KATAGO_HUMAN_MODEL || undefined;
  const humanSha = process.env.KATAGO_HUMAN_MODEL_SHA256 || undefined;
  if (humanModel !== undefined || humanSha !== undefined) {
    try {
      if (humanModel === undefined) throw new Error();
      await verifyModel(humanModel, humanSha, shutdown.signal);
    } catch {
      humanModel = undefined;
      if (!shutdown.signal.aborted) app.log.warn('KataGo Human SL model is missing or its SHA-256 did not match; continuing without it');
    }
  }
  if (!shutdown.signal.aborted) engine.start(humanModel);
} catch {
  if (!shutdown.signal.aborted) app.log.error('KataGo model is missing or its SHA-256 did not match');
}
