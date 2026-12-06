import type { FastifyInstance, FastifyRequest } from 'fastify';
import { historyScoringReason, oppositeGameColor, type AiGameSetup } from '../src/domain/aiGameRules';
import { POINT_COUNT, type Color } from '../src/domain/board';
import { collectGroup } from '../src/domain/rules';
import { ServiceError } from './errors';
import { GAME_LEVELS, GameStore, type GameFilter, type GameLevel, type GameRecord, type GameSnapshot } from './game-store';
import { aiSetupSchema, MAX_MOVES, replayHistory } from './protocol';

const prefix = '/api/games';
const pointSchema = { type: 'integer', minimum: 0, maximum: POINT_COUNT - 1 };
const revisionSchema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const snapshotSchema = {
  type: 'object', required: ['moves', 'dead', 'result'], additionalProperties: false,
  properties: {
    moves: { type: 'array', maxItems: MAX_MOVES, items: { anyOf: [pointSchema, { type: 'null' }] } },
    dead: { type: 'array', maxItems: POINT_COUNT, uniqueItems: true, items: pointSchema },
    result: { enum: [null, 'resigned', 'scored'] },
  },
};

export async function requireJson(req: FastifyRequest): Promise<void> {
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw new ServiceError('UNSUPPORTED_MEDIA_TYPE');
  }
}

function validateSnapshot(snapshot: GameSnapshot, { setup, playerColor }: GameRecord): void {
  const aiColor = oppositeGameColor(playerColor);
  const position = replayHistory(snapshot.moves, setup, aiColor);
  if (!position) throw new ServiceError('INVALID_HISTORY');
  const scoring = historyScoringReason(snapshot.moves, setup, aiColor) !== null;
  if ((scoring && snapshot.result === 'resigned') || (!scoring && (snapshot.result === 'scored' || snapshot.dead.length !== 0))) {
    throw new ServiceError('INVALID_HISTORY');
  }
  const remaining = new Set(snapshot.dead);
  for (const index of remaining) {
    const group = collectGroup(position.board, index);
    if (group.length === 0 || group.some((stone) => !remaining.has(stone))) {
      throw new ServiceError('INVALID_HISTORY');
    }
    for (const stone of group) remaining.delete(stone);
  }
}

export function registerGameRoutes(app: FastifyInstance, path?: string): void {
  let store: GameStore | undefined;
  if (path) {
    try {
      store = new GameStore(path);
      const opened = store;
      app.addHook('onClose', async () => {
        try { opened.close(); } catch { app.log.error('Unable to close game database'); }
      });
    } catch {
      app.log.error('Unable to open or migrate game database; saved games are unavailable');
    }
  }
  function withStore<T>(use: (store: GameStore) => T): T {
    if (!store) throw new ServiceError('GAMES_UNAVAILABLE');
    try {
      return use(store);
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      app.log.error('Game database operation failed');
      throw new ServiceError('GAMES_UNAVAILABLE');
    }
  }

  app.get<{ Querystring: { filter?: GameFilter; limit?: string; offset?: string } }>(prefix, {
    schema: { querystring: {
      type: 'object', additionalProperties: false,
      properties: {
        filter: { type: 'string', enum: ['active', 'finished', 'archived'] },
        limit: { type: 'string', pattern: '^[0-9]{1,3}$' },
        offset: { type: 'string', pattern: '^[0-9]{1,16}$' },
      },
    } },
  }, async ({ query }) => {
    const limit = Number(query.limit ?? 20);
    const offset = Number(query.offset ?? 0);
    if (limit < 1 || limit > 100 || !Number.isSafeInteger(offset)) throw new ServiceError('INVALID_REQUEST');
    return withStore((db) => db.list(query.filter ?? 'active', limit, offset));
  });

  app.post<{ Body: { playerColor: Color; level: GameLevel; setup?: AiGameSetup } }>(prefix, {
    onRequest: requireJson,
    schema: { body: {
      type: 'object', required: ['playerColor', 'level'], additionalProperties: false,
      properties: { playerColor: { enum: ['black', 'white'] }, level: { enum: GAME_LEVELS }, setup: aiSetupSchema },
    } },
  }, async ({ body }, reply) => {
    const record = withStore((db) => db.create(body.playerColor, body.level, body.setup));
    return reply.code(201).send(record);
  });

  const byId = prefix + '/:id';
  type Params = { id: string };
  app.get<{ Params: Params }>(byId, async ({ params }) => withStore((db) => db.get(params.id)));

  app.put<{ Params: Params; Body: { revision: number; snapshot: GameSnapshot } }>(byId, {
    onRequest: requireJson,
    schema: { body: {
      type: 'object', required: ['revision', 'snapshot'], additionalProperties: false,
      properties: { revision: revisionSchema, snapshot: snapshotSchema },
    } },
  }, async ({ params, body }) => withStore((db) => {
    const record = db.get(params.id);
    if (record.revision !== body.revision) throw new ServiceError('REVISION_CONFLICT');
    validateSnapshot(body.snapshot, record);
    return db.save(params.id, body.revision, body.snapshot);
  }));

  app.patch<{ Params: Params; Body: { revision: number; title?: string; archived?: boolean } }>(byId, {
    onRequest: requireJson,
    schema: { body: {
      type: 'object', additionalProperties: false, required: ['revision'],
      anyOf: [{ required: ['title'] }, { required: ['archived'] }],
      properties: {
        revision: revisionSchema, title: { type: 'string', maxLength: 120 }, archived: { type: 'boolean' },
      },
    } },
  }, async ({ params, body }) => {
    const { revision, archived } = body;
    const title = body.title?.trim();
    if (title !== undefined && (title.length === 0 || /[\u0000-\u001f\u007f]/u.test(title))) {
      throw new ServiceError('INVALID_REQUEST');
    }
    return withStore((db) => db.patch(params.id, revision, {
      ...(title === undefined ? {} : { title }), ...(archived === undefined ? {} : { archived }),
    }));
  });
}
