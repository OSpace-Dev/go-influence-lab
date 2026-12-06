import { describe, expect, it } from 'vitest';

import { createKataGoAdapter, KataGoApiError } from './katagoClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('katagoClient', () => {
  it('GET /api/katago/health 解析 ready 与 humanReady，缺省 humanReady 视为 false', async () => {
    const fullReadyAdapter = createKataGoAdapter(async () =>
      jsonResponse({ ready: true, humanReady: true }, 200),
    );
    expect(await fullReadyAdapter.checkHealth()).toEqual({ status: 'ready', humanReady: true });

    const challengeOnlyAdapter = createKataGoAdapter(async () =>
      jsonResponse({ ready: true, humanReady: false }, 200),
    );
    expect(await challengeOnlyAdapter.checkHealth()).toEqual({
      status: 'ready',
      humanReady: false,
    });

    const missingHumanFieldAdapter = createKataGoAdapter(async () =>
      jsonResponse({ ready: true }, 200),
    );
    expect(await missingHumanFieldAdapter.checkHealth()).toEqual({
      status: 'ready',
      humanReady: false,
    });

    const initAdapter = createKataGoAdapter(async () =>
      jsonResponse({ ready: false, humanReady: false, message: '模型加载中' }, 503),
    );
    expect(await initAdapter.checkHealth()).toEqual({
      status: 'initializing',
      humanReady: false,
      message: '模型加载中',
    });
  });

  it('GET /api/katago/health 在 404 或网络错误时返回 unavailable', async () => {
    const notFoundAdapter = createKataGoAdapter(async () => new Response('Not Found', { status: 404 }));
    const res404 = await notFoundAdapter.checkHealth();
    expect(res404.status).toBe('unavailable');
    if (res404.status === 'unavailable') {
      expect(res404.code).toBe('SERVICE_UNAVAILABLE');
    }

    const netAdapter = createKataGoAdapter(async () => {
      throw new TypeError('Failed to fetch');
    });
    const resNet = await netAdapter.checkHealth();
    expect(resNet.status).toBe('unavailable');
    if (resNet.status === 'unavailable') {
      expect(resNet.code).toBe('NETWORK_ERROR');
    }
  });

  it('POST /api/katago/move 发送四档棋力载荷并返回落子或停着', async () => {
    let capturedUrl = '';
    let capturedBody = '';
    const adapter = createKataGoAdapter(async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body ?? '');
      return jsonResponse({ move: 60 }, 200);
    });

    const move = await adapter.requestMove([72, null], 'beginner');
    expect(move).toBe(60);
    expect(capturedUrl).toBe('/api/katago/move');
    expect(JSON.parse(capturedBody)).toEqual({ moves: [72, null], level: 'beginner' });

    const context = { setup: { handicap: 2, komi: 4.5 }, aiColor: 'black' } as const;
    const signal = new AbortController().signal;
    await adapter.requestMove([], 'challenge', signal, context); // White to play, black is the opponent AI.
    expect(JSON.parse(capturedBody)).toEqual({ moves: [], level: 'challenge', ...context });

    const passAdapter = createKataGoAdapter(async () => jsonResponse({ move: null }, 200));
    expect(await passAdapter.requestMove([72], 'challenge')).toBeNull();
  });

  it('POST /api/katago/move 透传错误 JSON {code, message} 并拒绝越界应手', async () => {
    const busyAdapter = createKataGoAdapter(async () =>
      jsonResponse({ code: 'ENGINE_BUSY', message: '引擎正忙，请稍后重试' }, 409),
    );
    await expect(busyAdapter.requestMove([60], 'practice')).rejects.toMatchObject({
      name: 'KataGoApiError',
      code: 'ENGINE_BUSY',
      message: '引擎正忙，请稍后重试',
    });

    const badPayloadAdapter = createKataGoAdapter(async () => jsonResponse({ move: 999 }, 200));
    await expect(badPayloadAdapter.requestMove([60], 'advanced')).rejects.toBeInstanceOf(
      KataGoApiError,
    );
  });
});
