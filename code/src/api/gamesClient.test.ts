import { describe, expect, it } from 'vitest';

import { createGamesAdapter, GamesApiError, type GameRecord } from './gamesClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeRecord(overrides: Partial<GameRecord> = {}): GameRecord {
  return {
    id: 'game-1',
    revision: 1,
    title: '人机对局 #1',
    archived: false,
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:05:00.000Z',
    playerColor: 'black',
    level: 'practice',
    snapshot: {
      moves: [60, 72],
      dead: [],
      result: null,
    },
    ...overrides,
  };
}

describe('gamesClient', () => {
  it('GET /api/games 携带 filter/limit/offset 并解析列表响应', async () => {
    let capturedUrl = '';
    const record = makeRecord();
    const adapter = createGamesAdapter(async (input) => {
      capturedUrl = String(input);
      return jsonResponse({ games: [record], total: 12 });
    });

    const result = await adapter.listGames({ filter: 'active', limit: 10, offset: 20 });
    expect(capturedUrl).toBe('/api/games?filter=active&limit=10&offset=20');
    expect(result.total).toBe(12);
    expect(result.games).toHaveLength(1);
    expect(result.games[0]?.id).toBe('game-1');
  });

  it('POST /api/games 创建独立空局记录并返回 201 GameRecord', async () => {
    let capturedBody = '';
    const created = makeRecord({ id: 'game-new', revision: 0, snapshot: { moves: [], dead: [], result: null } });
    const adapter = createGamesAdapter(async (_input, init) => {
      capturedBody = String(init?.body ?? '');
      return jsonResponse(created, 201);
    });

    const result = await adapter.createGame({ playerColor: 'white', level: 'challenge' });
    expect(JSON.parse(capturedBody)).toEqual({ playerColor: 'white', level: 'challenge' });
    expect(result.id).toBe('game-new');
    expect(result.revision).toBe(0);
  });

  it('POST 传入开局设置，读取时保留新局设置并校验无效响应', async () => {
    const setup = { handicap: 5, komi: 4.5 } as const;
    const input = { playerColor: 'white', level: 'challenge', setup } as const;
    const adapter = createGamesAdapter(async (_url, request) => {
      expect(JSON.parse(String(request?.body))).toEqual(input);
      return jsonResponse(makeRecord({ ...input, snapshot: { moves: [], dead: [], result: null } }), 201);
    });
    expect((await adapter.createGame(input)).setup).toEqual(setup);
    const bad = createGamesAdapter(async () => jsonResponse({ ...makeRecord(), setup: { handicap: 1, komi: 4.5 } }));
    await expect(bad.getGame('game-1')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('PUT /api/games/:id 发送 revision 与 snapshot；409 标记为修订冲突', async () => {
    let capturedMethod = '';
    let capturedUrl = '';
    let capturedBody = '';
    const saved = makeRecord({ revision: 2, snapshot: { moves: [60, 72, 80], dead: [], result: null } });
    const adapter = createGamesAdapter(async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? '';
      capturedBody = String(init?.body ?? '');
      return jsonResponse(saved, 200);
    });

    const result = await adapter.saveSnapshot('game-1', 1, {
      moves: [60, 72, 80],
      dead: [],
      result: null,
    });
    expect(capturedMethod).toBe('PUT');
    expect(capturedUrl).toBe('/api/games/game-1');
    expect(JSON.parse(capturedBody)).toEqual({
      revision: 1,
      snapshot: { moves: [60, 72, 80], dead: [], result: null },
    });
    expect(result.revision).toBe(2);

    const conflictAdapter = createGamesAdapter(async () =>
      jsonResponse({ code: 'REVISION_CONFLICT', message: '版本已过期' }, 409),
    );
    await expect(
      conflictAdapter.saveSnapshot('game-1', 1, { moves: [60], dead: [], result: null }),
    ).rejects.toMatchObject({
      name: 'GamesApiError',
      httpStatus: 409,
      isConflict: true,
      retryable: false,
    });
  });

  it('PATCH /api/games/:id 仅发送传入的 title/archived 字段并校验响应', async () => {
    let capturedBody = '';
    const updated = makeRecord({ revision: 3, title: '布局练习', archived: true });
    const adapter = createGamesAdapter(async (_input, init) => {
      capturedBody = String(init?.body ?? '');
      return jsonResponse(updated, 200);
    });

    const result = await adapter.patchGame('game-1', { revision: 2, title: '布局练习', archived: true });
    expect(JSON.parse(capturedBody)).toEqual({ revision: 2, title: '布局练习', archived: true });
    expect(result.title).toBe('布局练习');
    expect(result.archived).toBe(true);
  });

  it('静态托管返回 404 或非 JSON 时标记 unavailable', async () => {
    const htmlAdapter = createGamesAdapter(
      async () => new Response('<html>SPA</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    await expect(htmlAdapter.listGames({ filter: 'active', limit: 10, offset: 0 })).rejects.toMatchObject({
      name: 'GamesApiError',
      unavailable: true,
    });

    const notFoundAdapter = createGamesAdapter(async () => new Response('Not Found', { status: 404 }));
    await expect(notFoundAdapter.listGames({ filter: 'active', limit: 10, offset: 0 })).rejects.toBeInstanceOf(
      GamesApiError,
    );
  });
});
