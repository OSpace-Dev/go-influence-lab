import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { GameRecord, GameSnapshot } from './game-store';

const host = '127.0.0.1:18765';
const headers = { host, origin: 'http://' + host, 'content-type': 'application/json' };
const prefix = '/api/games';
const empty = { moves: [], dead: [], result: null } satisfies GameSnapshot;
let directory: string;
let dbPath: string;
const openApps = new Set<ReturnType<typeof createApp>>();

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'go-game-store-'));
  dbPath = join(directory, 'go.sqlite');
});
afterEach(async () => {
  try {
    await Promise.all([...openApps].map((app) => app.close()));
  } finally {
    openApps.clear();
    await rm(directory, { recursive: true, force: true });
  }
});

function setup(path: string | null = dbPath, staticRoot?: string) {
  const app = createApp({
    engine: { ready: true, humanReady: false, move: async () => 72, stop: async () => {} },
    publicPort: 18765, ...(path === null ? {} : { gameDbPath: path }), ...(staticRoot ? { staticRoot } : {}),
  });
  openApps.add(app);
  const get = (url = prefix) => app.inject({ url, headers });
  const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object | string,
    override: Record<string, string> = {}) => app.inject({ method, url, payload, headers: { ...headers, ...override } });
  const create = async (playerColor = 'black', level = 'challenge', setup?: GameRecord['setup']) => {
    const response = await send('POST', prefix, { playerColor, level, setup });
    expect(response.statusCode, response.body).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    return response.json<GameRecord>();
  };
  const save = (id: string, revision: number, snapshot: GameSnapshot) => send('PUT', `${prefix}/${id}`, { revision, snapshot });
  const patch = (id: string, revision: number, changes: object) => send('PATCH', `${prefix}/${id}`, { revision, ...changes });
  const close = async () => { await app.close(); openApps.delete(app); };
  return { app, get, send, create, save, patch, close };
}

function failure(response: { statusCode: number; json: () => unknown }, status: number, code: string) {
  expect(response.statusCode).toBe(status);
  expect(response.json()).toEqual({ code, message: expect.any(String) });
}

function record(response: { statusCode: number; body: string; json: <T>() => T }): GameRecord {
  expect(response.statusCode, response.body).toBe(200);
  return response.json<GameRecord>();
}

describe('SQLite game archive API', () => {
  it('creates independent empty games, resumes after close/reopen, and restores a consistent online backup', async () => {
    const first = setup();
    const a = await first.create('white', 'beginner');
    const b = await first.create('black', 'practice');
    expect(a).toEqual({
      id: expect.any(String), revision: 0, title: expect.any(String), archived: false, playerColor: 'white',
      level: 'beginner', createdAt: expect.any(String), updatedAt: a.createdAt, snapshot: empty,
    });
    expect(new Date(a.createdAt).toISOString()).toBe(a.createdAt);
    expect(b.id).not.toBe(a.id);
    const saved = record(await first.save(a.id, a.revision, { ...empty, moves: [180, null, 0] }));
    expect(saved).toEqual({ ...a, revision: 1, updatedAt: saved.updatedAt, snapshot: { ...empty, moves: [180, null, 0] } });
    const renamed = record(await first.patch(a.id, saved.revision, { title: '  中盘练习  ' }));
    expect(renamed).toEqual({ ...saved, title: '中盘练习', revision: 2, updatedAt: renamed.updatedAt });
    expect((await first.send('POST', '/api/katago/move', { moves: saved.snapshot.moves, level: 'challenge' })).json()).toEqual({ move: 72 });
    expect(record(await first.get(`${prefix}/${a.id}`))).toEqual(renamed); // KataGo is never a second writer.

    const backupPath = join(directory, 'backup.sqlite');
    const source = new DatabaseSync(dbPath, { readOnly: true });
    try {
      expect(source.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
      expect(source.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
      await backup(source, backupPath);
    } finally {
      source.close();
    }
    await first.close();
    for (const path of [dbPath, backupPath]) {
      const reopened = setup(path);
      expect(record(await reopened.get(`${prefix}/${a.id}`))).toEqual(renamed);
      expect(record(await reopened.get(`${prefix}/${b.id}`))).toEqual(b);
      await reopened.close();
    }
  });

  it('persists immutable setup and scores only legal play through the third genuine AI pass', async () => {
    const api = setup();
    const opening = { handicap: 2, komi: 4.5 } as const;
    const game = await api.create('white', 'challenge', opening);
    expect(game).toMatchObject({ setup: opening, snapshot: empty });
    const moves = [0, null, 1, null, 2, null];
    failure(await api.save(game.id, 0, { ...empty, moves: [72] }), 400, 'INVALID_HISTORY');
    failure(await api.save(game.id, 0, { moves: moves.slice(0, -1), dead: [72], result: 'scored' }), 400, 'INVALID_HISTORY');
    failure(await api.save(game.id, 0, { ...empty, moves: [...moves, 3] }), 400, 'INVALID_HISTORY');
    failure(await api.save(game.id, 0, { ...empty, moves, result: 'resigned' }), 400, 'INVALID_HISTORY');
    const draft = { ...empty, moves, dead: [72] }; // A setup stone can be marked like any other stone.
    expect(record(await api.save(game.id, 0, draft)).snapshot).toEqual(draft);
    const scored = { ...draft, result: 'scored' } as const;
    expect(record(await api.save(game.id, 1, scored)).snapshot).toEqual(scored);
    failure(await api.patch(game.id, 2, { setup: { handicap: 0, komi: 7.5 } }), 400, 'INVALID_REQUEST');
    await api.close();
    const reopened = setup();
    expect(record(await reopened.get(`${prefix}/${game.id}`))).toMatchObject({ setup: opening, snapshot: scored });
  });

  it('migrates a v1 archive without applying three-pass scoring to existing histories', async () => {
    const previous = setup();
    const game = await previous.create('white');
    const snapshot = { ...empty, moves: [null, 0, null, 1, null, 2] };
    record(await previous.save(game.id, 0, snapshot));
    await previous.close();
    const db = new DatabaseSync(dbPath);
    try {
      // Reconstruct the v1 schema: same tables and indices, without the nullable setup column.
      db.exec('ALTER TABLE games DROP COLUMN setup; PRAGMA user_version = 1');
    } finally {
      db.close();
    }
    const migrated = setup();
    const restored = record(await migrated.get(`${prefix}/${game.id}`));
    expect(restored).not.toHaveProperty('setup');
    expect(restored.snapshot).toEqual(snapshot);
    expect(record(await migrated.save(game.id, restored.revision, { ...snapshot, moves: [...snapshot.moves, 3] })).revision).toBe(2);
  });

  it('uses stable pagination, with disjoint active, finished, and archived filters', async () => {
    const api = setup();
    const active = [await api.create(), await api.create(), await api.create()];
    const resigned = await api.create();
    const scored = await api.create();
    const archived = await api.create();
    const draft = { ...empty, moves: [null, null] };
    record(await api.save(active[0]!.id, 0, draft));
    record(await api.save(resigned.id, 0, { ...empty, result: 'resigned' }));
    record(await api.save(scored.id, 0, { ...draft, result: 'scored' }));
    record(await api.patch(scored.id, 1, { archived: true }));
    record(await api.patch(archived.id, 0, { archived: true }));

    const full = (await api.get()).json<{ games: GameRecord[]; total: number }>();
    expect(full.total).toBe(3);
    expect(full.games.map((g) => g.id).sort()).toEqual(active.map((g) => g.id).sort());
    for (let i = 0; i < 3; i++) {
      expect((await api.get(`${prefix}?filter=active&limit=1&offset=${i}`)).json()).toEqual({ games: [full.games[i]], total: 3 });
    }
    expect((await api.get(`${prefix}?limit=1&offset=3`)).json()).toEqual({ games: [], total: 3 });
    const ids = async (filter: string) => {
      const result = (await api.get(`${prefix}?filter=${filter}`)).json<{ games: GameRecord[]; total: number }>();
      expect(result.total).toBe(result.games.length);
      return result.games.map((g) => g.id).sort();
    };
    expect(await ids('finished')).toEqual([resigned.id]);
    expect(await ids('archived')).toEqual([scored.id, archived.id].sort());
    const restored = record(await api.patch(scored.id, 2, { archived: false }));
    expect(restored.snapshot.result).toBe('scored');
    expect(await ids('finished')).toEqual([scored.id, resigned.id].sort());
  });

  it('compares revisions atomically across connections and distinguishes missing games', async () => {
    const clientA = setup();
    const game = await clientA.create();
    const clientB = setup();
    const results = await Promise.all([
      clientA.save(game.id, 0, { ...empty, moves: [180] }),
      clientB.patch(game.id, 0, { title: '第二标签页', archived: true }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    failure(results.find((r) => r.statusCode === 409)!, 409, 'REVISION_CONFLICT');
    const winner = record(results.find((r) => r.statusCode === 200)!);
    expect(winner.revision).toBe(1);
    failure(await clientB.save(game.id, 0, empty), 409, 'REVISION_CONFLICT');
    failure(await clientA.patch(game.id, 0, { archived: false }), 409, 'REVISION_CONFLICT');
    expect(record(await clientB.get(`${prefix}/${game.id}`))).toEqual(winner);
    failure(await clientA.get(`${prefix}/unknown`), 404, 'NOT_FOUND');
    failure(await clientA.save('unknown', 0, empty), 404, 'NOT_FOUND');
    failure(await clientB.patch('unknown', 0, { title: 'missing' }), 404, 'NOT_FOUND');
  });

  it('replays rules and validates scoring draft, whole-group markings, confirmation, undo and resignation', async () => {
    const api = setup();
    const game = await api.create('white');
    // Black's group at 0/1 and white's stone at 360 remain occupied at double pass.
    const draft: GameSnapshot = { moves: [0, 360, 1, null, null], dead: [1, 0], result: null };
    for (const snapshot of [
      { ...empty, moves: [0, 0] },
      { ...empty, moves: [1, null, 19, 0] }, // Suicide.
      { ...empty, moves: [2, 1, 20, 19, 0, 1] }, // Immediate ko recapture.
      { ...empty, moves: [null, null, 0] },
      { ...empty, moves: [0, null], dead: [0] },
      { ...empty, moves: [0, null], result: 'scored' },
      { ...draft, dead: [0] }, { ...draft, dead: [2] },
      { ...draft, dead: [], result: 'resigned' },
    ] satisfies GameSnapshot[]) failure(await api.save(game.id, 0, snapshot), 400, 'INVALID_HISTORY');
    failure(await api.save(game.id, 0, { ...draft, dead: [0, 0] }), 400, 'INVALID_REQUEST');
    expect(record(await api.get(`${prefix}/${game.id}`))).toEqual(game);

    expect(record(await api.save(game.id, 0, draft)).snapshot).toEqual(draft);
    const scored = { ...draft, result: 'scored' } as const;
    expect(record(await api.save(game.id, 1, scored)).snapshot).toEqual(scored);
    expect(record(await api.save(game.id, 2, draft)).snapshot).toEqual(draft);
    const undo = { ...empty, moves: draft.moves.slice(0, -1) };
    expect(record(await api.save(game.id, 3, undo)).snapshot).toEqual(undo);
    const resigned = { ...undo, result: 'resigned' } as const;
    expect(record(await api.save(game.id, 4, resigned))).toMatchObject({ playerColor: 'white', snapshot: resigned });
  });

  it('enforces local-only requests, JSON, payload bounds, and strict types', async () => {
    const api = setup();
    const game = await api.create();
    const byId = `${prefix}/${game.id}`;
    const valid = { playerColor: 'white', level: 'beginner' };
    failure(await api.send('POST', prefix, valid, { host: 'evil.invalid' }), 403, 'FORBIDDEN');
    failure(await api.send('POST', prefix, valid, { origin: 'http://evil.invalid' }), 403, 'FORBIDDEN');
    failure(await api.send('PUT', byId, { revision: 0, snapshot: empty }, { origin: 'null' }), 403, 'FORBIDDEN');
    failure(await api.send('PATCH', byId, { revision: 0, archived: true }, { origin: 'http://localhost:18765' }), 403, 'FORBIDDEN');
    failure(await api.app.inject({ url: prefix, headers: { host, origin: 'http://evil.invalid' } }), 403, 'FORBIDDEN');
    failure(await api.send('PATCH', byId, 'abc', { 'content-type': 'text/plain' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
    failure(await api.send('POST', prefix, ' '.repeat(65536) + JSON.stringify(valid)), 413, 'BODY_TOO_LARGE');
    for (const query of ['filter=all', 'limit=0', 'limit=101', 'limit=1&limit=2', 'offset=-1', 'offset=9007199254740992', 'typo=active']) {
      failure(await api.get(`${prefix}?${query}`), 400, 'INVALID_REQUEST');
    }
    failure(await api.send('POST', prefix, { ...valid, level: 'fast' }), 400, 'INVALID_REQUEST');
    for (const setup of [null, {}, { handicap: 1, komi: 7.5 }, { handicap: 2, komi: '4.5' },
      { handicap: 10, komi: 4.5 }, { handicap: 0, komi: 4.7 }]) {
      failure(await api.send('POST', prefix, { ...valid, setup }), 400, 'INVALID_REQUEST');
    }
    failure(await api.send('POST', prefix, { ...valid, id: 'override' }), 400, 'INVALID_REQUEST');
    for (const snapshot of [
      { ...empty, moves: ['0'] }, { ...empty, moves: [361] }, { ...empty, moves: Array(1001).fill(0) },
      { ...empty, result: 'white-resigned' }, { ...empty, pending: true },
    ]) failure(await api.send('PUT', byId, { revision: 0, snapshot }), 400, 'INVALID_REQUEST');
    for (const body of [
      { revision: '0', title: 'oops' }, { revision: 0 }, { revision: 0, archived: 'true' },
      { revision: 0, title: '  ' }, { revision: 0, title: '棋'.repeat(121) }, { revision: 0, title: 'a\u0000b' },
    ]) failure(await api.send('PATCH', byId, body), 400, 'INVALID_REQUEST');
    expect(record(await api.get(byId))).toEqual(game);
  });

  it('returns a sanitized storage error while a competing writer holds the database lock, then retries safely', async () => {
    const api = setup();
    const game = await api.create();
    const writer = new DatabaseSync(dbPath);
    try {
      writer.exec('BEGIN IMMEDIATE');
      const rejected = await api.save(game.id, 0, { ...empty, moves: [0] });
      failure(rejected, 503, 'GAMES_UNAVAILABLE');
      expect(rejected.body).not.toContain(directory);
      expect(record(await api.get(`${prefix}/${game.id}`))).toEqual(game);
    } finally {
      writer.close();
    }
    expect(record(await api.save(game.id, 0, { ...empty, moves: [0] })).revision).toBe(1);
  });

  it('keeps static files and legacy KataGo working with no database, an invalid path, or a future schema', async () => {
    const staticRoot = join(directory, 'dist');
    await mkdir(staticRoot);
    await writeFile(join(staticRoot, 'index.html'), '<h1>Board</h1>');
    const newer = new DatabaseSync(dbPath);
    newer.exec('PRAGMA user_version = 3');
    newer.close();
    for (const path of [null, join(directory, 'missing', 'go.sqlite'), dbPath]) {
      const api = setup(path, staticRoot);
      const games = await api.get();
      failure(games, 503, 'GAMES_UNAVAILABLE');
      expect(games.body).not.toContain(directory);
      expect((await api.get('/')).body).toContain('<h1>Board</h1>');
      expect((await api.get('/api/katago/health')).json()).toEqual({ ready: true, humanReady: false });
      expect((await api.send('POST', '/api/katago/move', { moves: [], level: 'fast' })).json()).toEqual({ move: 72 });
      await api.close();
    }
    const untouched = new DatabaseSync(dbPath, { readOnly: true });
    try { expect(untouched.prepare('PRAGMA user_version').get()?.user_version).toBe(3); } finally { untouched.close(); }
  });
});
