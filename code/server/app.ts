import staticFiles from '@fastify/static';
import Fastify from 'fastify';
import type { AiMoveContext } from '../src/domain/aiGameRules';
import { POINT_COUNT } from '../src/domain/board';
import type { AnalysisEngine } from './engine';
import { ServiceError } from './errors';
import { registerGameRoutes, requireJson } from './game-routes';
import { aiSetupSchema, LEVELS, MAX_MOVES, object, replay, type Level, type Move } from './protocol';

const prefix = '/api/katago';
const bodyLimit = 64 * 1024;
type MoveBody = { moves: Move[]; level: Level } & Partial<AiMoveContext>;
type AppOptions = {
  engine: Pick<AnalysisEngine, 'ready' | 'humanReady' | 'move' | 'stop'>;
  staticRoot?: string;
  gameDbPath?: string;
  publicPort: number;
  logger?: boolean;
};

const moveSchema = {
  type: 'object', required: ['moves', 'level'], additionalProperties: false,
  properties: {
    level: { type: 'string', enum: LEVELS },
    setup: aiSetupSchema,
    aiColor: { enum: ['black', 'white'] },
    moves: {
      type: 'array', maxItems: MAX_MOVES,
      items: { anyOf: [{ type: 'integer', minimum: 0, maximum: POINT_COUNT - 1 }, { type: 'null' }] },
    },
  },
};

export function createApp({ engine, staticRoot, gameDbPath, publicPort, logger = false }: AppOptions) {
  const app = Fastify({
    logger, logController: new Fastify.LogController({ disableRequestLogging: true }), trustProxy: false,
    bodyLimit, requestTimeout: 15_000, connectionTimeout: 15_000,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
  });
  const hosts = new Set(['127.0.0.1', 'localhost'].map((host) => publicPort === 80 ? host : host + ':' + publicPort));
  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host?.toLowerCase();
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!host || !hosts.has(host)) throw new ServiceError('FORBIDDEN');
    const usesOrigin = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' ||
      /^\/api\/games(?:[/?]|$)/.test(req.url);
    if (usesOrigin && req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) {
      throw new ServiceError('FORBIDDEN');
    }
  });
  app.setErrorHandler((error, _req, reply) => {
    const status = object(error)?.statusCode;
    let safe: ServiceError;
    if (error instanceof ServiceError) safe = error;
    else if (status === 413) safe = new ServiceError('BODY_TOO_LARGE');
    else if (status === 415) safe = new ServiceError('UNSUPPORTED_MEDIA_TYPE');
    else if (status === 400) safe = new ServiceError('INVALID_REQUEST');
    else if (status === 404) safe = new ServiceError('NOT_FOUND');
    else {
      app.log.error('Unhandled local service error');
      safe = new ServiceError('INTERNAL_ERROR');
    }
    void reply.code(safe.status).send({ code: safe.code, message: safe.message });
  });
  app.setNotFoundHandler(() => { throw new ServiceError('NOT_FOUND'); });
  app.addHook('preClose', async () => { await engine.stop(); });

  app.get(prefix + '/health', async () => ({ ready: engine.ready, humanReady: engine.humanReady }));
  app.post<{ Body: MoveBody }>(prefix + '/move', {
    schema: { body: moveSchema },
    onRequest: requireJson,
  }, async (req, reply) => {
    const { moves, level, setup, aiColor } = req.body;
    if ((setup === undefined) !== (aiColor === undefined)) throw new ServiceError('INVALID_REQUEST');
    // `aiColor` identifies whose passes end the game, not whose turn we can analyze.
    const position = replay(moves, setup, aiColor);
    if (!position) throw new ServiceError('INVALID_HISTORY');
    const controller = new AbortController();
    const abort = () => controller.abort();
    // IncomingMessage close also fires on a normally consumed body; observe
    // the outgoing response instead, while the browser is awaiting its move.
    reply.raw.once('close', abort);
    if (reply.raw.destroyed) abort();
    try {
      return { move: await engine.move(moves, position, level, controller.signal, setup) };
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      reply.hijack(); // No response/log after the peer disconnects.
    } finally {
      reply.raw.off('close', abort);
    }
  });
  registerGameRoutes(app, gameDbPath);
  if (staticRoot) void app.register(staticFiles, { root: staticRoot, dotfiles: 'ignore' });
  return app;
}
