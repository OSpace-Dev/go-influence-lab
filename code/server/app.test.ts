import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { AnalysisEngine, type EngineOptions } from './engine';

const host = '127.0.0.1:18765';
const origin = 'http://' + host;
const headers = { host, origin, 'content-type': 'application/json' };
const path = '/api/katago';
const fixtures: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of fixtures.splice(0).reverse()) await close(); });

async function setup(options: Partial<EngineOptions> = {}, serveStatic = false) {
  let staticRoot: string | undefined;
  if (serveStatic) {
    staticRoot = await mkdtemp(join(tmpdir(), 'katago-static-'));
    const dir = staticRoot;
    fixtures.push(() => rm(dir, { recursive: true, force: true }));
    await writeFile(join(dir, 'index.html'), '<h1>Board</h1>');
  }
  const logs: string[] = [];
  const engine = new AnalysisEngine({
    executable: process.execPath, args: [fileURLToPath(new URL('./fake-engine.mjs', import.meta.url))],
    startupMs: 1500, moveMs: 800, drainMs: 375, retryBaseMs: 120,
    log: (event, detail) => { logs.push((event + ' ' + (detail ?? '')).trim()); if (process.env.TEST_ENGINE_LOG) console.log(event, detail); },
    ...options,
  });
  const app = createApp({ engine, publicPort: 18765, ...(staticRoot ? { staticRoot } : {}) });
  fixtures.push(() => app.close());
  await app.ready();
  const health = () => app.inject({ url: path + '/health', headers: { host } });
  const post = (payload: object | string, override: Record<string, string> = {}) => app.inject({
    method: 'POST', url: path + '/move', headers: { ...headers, ...override }, payload,
  });
  const move = (moves: (number | null)[] = [], level = 'fast') => post({ moves, level });
  const ready = () => expect.poll(() => engine.ready, { timeout: 3000 }).toBe(true);
  const pending = () => expect.poll(() => logs.includes('KataGo stderr test query pending')).toBe(true);
  return { app, engine, health, post, move, ready, pending, logs };
}

function failure(response: { statusCode: number; json: () => unknown }, status: number, code: string) {
  expect(response.statusCode).toBe(status);
  expect(response.json()).toEqual({ code, message: expect.any(String) });
}

describe('local KataGo API with a subprocess', () => {
  it('serves static and cold health, then validates output ID/turn/finality/order and forwards pass', async () => {
    const { app, engine, health, ready, move } = await setup({}, true);
    expect((await app.inject({ url: '/', headers })).body).toContain('<h1>Board</h1>');
    expect((await health()).json()).toEqual({ ready: false, humanReady: false });
    failure(await move(), 503, 'ENGINE_UNAVAILABLE');
    engine.start();
    await ready();
    expect((await health()).json()).toEqual({ ready: true, humanReady: false });
    for (const level of ['beginner', 'practice', 'advanced']) failure(await move([], level), 503, 'HUMAN_MODEL_UNAVAILABLE');
    expect((await move()).json()).toEqual({ move: 72 }); // Q16
    expect((await move([null, 360], 'challenge')).json()).toEqual({ move: 72 });
    expect((await move([0])).json()).toEqual({ move: null });
    expect((await move([null, 360], 'standard')).json()).toEqual({ move: 72 });
    failure(await move([4]), 502, 'ENGINE_RESULT_INVALID');
    expect((await move()).statusCode).toBe(200);
  });

  it('analyzes the actual turn in a handicap game (including player guidance), but not either scoring terminal', async () => {
    const args = [fileURLToPath(new URL('./fake-engine.mjs', import.meta.url)), 'handicap'];
    const { engine, ready, post } = await setup({ args });
    const input = { setup: { handicap: 2, komi: 4.5 }, aiColor: 'black', level: 'challenge' };
    engine.start();
    await ready();
    // White is next, although the opponent AI is black. Q16 is an occupied setup stone.
    expect((await post({ ...input, moves: [] })).json()).toEqual({ move: 342 });
    const moves = [0, null, 1, null, 2];
    expect((await post({ ...input, moves })).json()).toEqual({ move: 342 });
    for (const ended of [[null, null], [...moves, null], [...moves, null, 3], [72]]) {
      failure(await post({ ...input, moves: ended }), 400, 'INVALID_HISTORY');
    }
    failure(await post({ setup: input.setup, level: input.level, moves: [] }), 400, 'INVALID_REQUEST');
    failure(await post({ aiColor: input.aiColor, level: input.level, moves: [] }), 400, 'INVALID_REQUEST');
  });

  it('warms Human SL, samples all three ranks and keeps challenge on normal search', async () => {
    let calls = 0;
    const { engine, move, ready, health } = await setup({ rng: () => { calls++; return 0.55; } });
    engine.start('verified-human.bin.gz');
    await ready();
    expect((await health()).json()).toEqual({ ready: true, humanReady: true });
    expect(calls).toBe(0);
    expect((await move([0], 'beginner')).json()).toEqual({ move: 360 });
    expect((await move([1], 'practice')).json()).toEqual({ move: 8 });
    expect((await move([2], 'advanced')).json()).toEqual({ move: 8 });
    expect(calls).toBe(3);
    failure(await move([3], 'beginner'), 502, 'ENGINE_RESULT_INVALID');
    expect((await move([null, 360], 'challenge')).json()).toEqual({ move: 72 });
  });

  it.each(['crash-human', 'missing-human-policy', 'hang-human'])('falls back to main-only after Human startup failure: %s', async (mode) => {
    const args = [fileURLToPath(new URL('./fake-engine.mjs', import.meta.url)), mode];
    const { engine, health, ready, move, logs } = await setup({ args, startupMs: 600 });
    engine.start('verified-human.bin.gz');
    await ready();
    expect((await health()).json()).toEqual({ ready: true, humanReady: false });
    expect(logs.filter((line) => line.includes('retrying without Human SL'))).toHaveLength(1);
    failure(await move([], 'advanced'), 503, 'HUMAN_MODEL_UNAVAILABLE');
    expect((await move([null, 360], 'challenge')).json()).toEqual({ move: 72 });
  });

  it('rejects nonlocal requests, unsupported media types and invalid histories before dispatch', async () => {
    const { post, move, app } = await setup();
    const valid = { moves: [], level: 'fast' };
    failure(await post(valid, { host: 'evil.invalid:18765', 'x-forwarded-host': host }), 403, 'FORBIDDEN');
    for (const origin of ['null', 'https://' + host, 'http://localhost:18765', 'http://127.0.0.1:8080']) {
      failure(await post(valid, { origin }), 403, 'FORBIDDEN');
    }
    failure(await post('foo', { 'content-type': 'text/plain' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
    for (const payload of [
      { ...valid, config: 'secret' }, { moves: [] }, { level: 'fast' }, { ...valid, moves: '[]' },
      ...['0', -1, 361, 0.5, true, {}].map((bad) => ({ ...valid, moves: [bad] })),
      { ...valid, moves: Array(1001).fill(null) }, { ...valid, level: ['fast'] }, '{',
      '{"__proto__":{},"moves":[],"level":"fast"}',
    ]) failure(await post(payload), 400, 'INVALID_REQUEST');
    failure(await post(' '.repeat(65536) + JSON.stringify(valid)), 413, 'BODY_TOO_LARGE');
    for (const history of [[0, 0], [null, null], [null, null, 0]]) failure(await move(history), 400, 'INVALID_HISTORY');
    const preflight = await app.inject({ method: 'OPTIONS', url: path + '/move', headers });
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    failure(await app.inject({ url: path + '/missing', headers }), 404, 'NOT_FOUND');
  });

  it('times out, refuses concurrency through ACK, then reuses the same process after final', async () => {
    const { engine, move, ready, pending, logs } = await setup({ moveMs: 150 });
    engine.start();
    await ready();
    const slow = move([1]);
    await pending();
    failure(await move(), 429, 'ENGINE_BUSY');
    failure(await slow, 504, 'ENGINE_TIMEOUT');
    failure(await move(), 429, 'ENGINE_BUSY');
    await expect.poll(async () => (await move()).statusCode).toBe(200);
    expect(logs.filter((line) => line === 'KataGo ready')).toHaveLength(1);
  });

  it('cancels on a real client disconnect; ACK alone causes recycle and warmup', async () => {
    const { app, engine, move, ready, pending, logs } = await setup({ moveMs: 2500 });
    engine.start();
    await ready();
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
    const req = request(addr + path + '/move', { method: 'POST', headers });
    req.on('error', () => {}); // Expected client-side ECONNRESET on destroy.
    req.end(JSON.stringify({ moves: [2], level: 'fast' }));
    await pending();
    req.destroy();
    failure(await move(), 429, 'ENGINE_BUSY');
    await expect.poll(() => engine.ready).toBe(false);
    failure(await move(), 503, 'ENGINE_UNAVAILABLE');
    await ready();
    expect(logs).toContain('KataGo retiring terminate did not finish');
    expect((await move()).statusCode).toBe(200);
  });

  it.each([[3, 'exit'], [5, 'oversized stdout'], [6, 'malformed stdout']])('recovers from %s (%s)', async (index) => {
    const { engine, ready, move } = await setup();
    engine.start();
    await ready();
    failure(await move([index]), 503, 'ENGINE_UNAVAILABLE');
    expect(engine.ready).toBe(false);
    await ready();
    expect((await move()).statusCode).toBe(200);
  });

  it('never marks a stuck cold engine ready; closing stops the retry loop', async () => {
    const args = [fileURLToPath(new URL('./fake-engine.mjs', import.meta.url)), 'hang-startup'];
    const { app, engine, health, logs } = await setup({ args, startupMs: 100 });
    engine.start();
    await expect.poll(() => logs.includes('KataGo retiring warmup timeout')).toBe(true);
    expect((await health()).json()).toEqual({ ready: false, humanReady: false });
    await app.close();
    const count = logs.length;
    await wait(250);
    expect(logs).toHaveLength(count);
  });
});
