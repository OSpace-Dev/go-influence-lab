import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_SETUP } from '../domain/aiGameRules';
import { createKataGoAdapter, KataGoApiError } from './katagoClient';
import { createSuggestionPort, SUGGESTION_LEVEL } from './suggestionClient';

interface CapturedRequest {
  url: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFetch(result: () => Response | Promise<Response>) {
  const requests: CapturedRequest[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push({
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    });
    return result();
  };
  return { requests, fetchImpl };
}

const signal = () => new AbortController().signal;

describe('suggestionClient', () => {
  it('复用 /api/katago/move，并同时带上 setup 与 aiColor', async () => {
    const { requests, fetchImpl } = createFetch(() => jsonResponse({ move: 48 }));
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));

    const move = await port.requestSuggestion(
      {
        moves: [3, 15],
        context: { setup: { handicap: 2, komi: 6.5 }, aiColor: 'white' },
      },
      signal(),
    );

    expect(move).toBe(48);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('/api/katago/move');
    expect(requests[0]!.body).toEqual({
      moves: [3, 15],
      level: SUGGESTION_LEVEL,
      setup: { handicap: 2, komi: 6.5 },
      aiColor: 'white',
    });
  });

  it('建议用标准引擎档，不用拟人档（拟人档是随机采样，不能当推荐）', async () => {
    const { requests, fetchImpl } = createFetch(() => jsonResponse({ move: 1 }));
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));
    await port.requestSuggestion(
      { moves: [], context: { setup: DEFAULT_AI_SETUP, aiColor: 'white' } },
      signal(),
    );
    expect(SUGGESTION_LEVEL).toBe('challenge');
    expect((requests[0]!.body as { level: string }).level).toBe('challenge');
  });

  it('旧档没有 setup 时不带 setup/aiColor（服务端按「只双停」解释）', async () => {
    const { requests, fetchImpl } = createFetch(() => jsonResponse({ move: 5 }));
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));

    await port.requestSuggestion({ moves: [3], context: undefined }, signal());

    const body = requests[0]!.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['level', 'moves']);
    expect(body.setup).toBeUndefined();
    expect(body.aiColor).toBeUndefined();
  });

  it('返回 null 表示建议停一手，不是错误', async () => {
    const { fetchImpl } = createFetch(() => jsonResponse({ move: null }));
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));
    await expect(
      port.requestSuggestion(
        { moves: [3], context: { setup: DEFAULT_AI_SETUP, aiColor: 'white' } },
        signal(),
      ),
    ).resolves.toBeNull();
  });

  it('服务端拒绝（如三停终局判定）原样抛出，不偷偷改成不带上下文的请求', async () => {
    const { requests, fetchImpl } = createFetch(() =>
      jsonResponse({ code: 'INVALID_HISTORY', message: '棋局历史含非法着法，或对局已经结束。' }, 400),
    );
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));

    const error = await port
      .requestSuggestion(
        { moves: [3, null, 5, null, 7, null], context: { setup: DEFAULT_AI_SETUP, aiColor: 'white' } },
        signal(),
      )
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(KataGoApiError);
    expect((error as KataGoApiError).code).toBe('INVALID_HISTORY');
    // 只发一次：绝不为了绕过校验而重试一个不带 setup 的请求（那会改变终局语义）。
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body).toHaveProperty('setup');
  });

  it('中断会向上传递，不会被吞成普通错误', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const abortSignal = init?.signal;
        if (abortSignal === null || abortSignal === undefined) {
          return;
        }
        abortSignal.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const port = createSuggestionPort(createKataGoAdapter(fetchImpl));

    const controller = new AbortController();
    const pending = port.requestSuggestion(
      { moves: [], context: { setup: DEFAULT_AI_SETUP, aiColor: 'black' } },
      controller.signal,
    );
    controller.abort();
    const error = await pending.catch((cause: unknown) => cause);
    expect((error as Error).name).toBe('AbortError');
  });
});
