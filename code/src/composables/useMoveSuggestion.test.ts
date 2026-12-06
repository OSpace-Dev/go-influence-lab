import { afterEach, describe, expect, it } from 'vitest';
import { effectScope, nextTick, shallowRef } from 'vue';

import { KataGoApiError } from '../api/katagoClient';
import type { SuggestionPort, SuggestionRequest } from '../api/suggestionClient';
import { DEFAULT_AI_SETUP, type AiMoveContext } from '../domain/aiGameRules';
import {
  MAX_SUGGESTION_MOVES,
  suggestionPositionKey,
  useMoveSuggestion,
  type MoveSuggestionSession,
  type SuggestionContext,
} from './useMoveSuggestion';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface PendingCall {
  request: SuggestionRequest;
  signal: AbortSignal;
  deferred: Deferred<number | null>;
}

/** 假通道：记录每次请求（含 signal），由测试决定何时、以什么结果返回。 */
function createFakePort() {
  const calls: PendingCall[] = [];
  const port: SuggestionPort = {
    requestSuggestion(request, signal) {
      const deferred = createDeferred<number | null>();
      calls.push({ request, signal, deferred });
      // 像真实通道一样对 abort 立即收尾，否则测试会卡在未 settle 的 promise 上。
      signal.addEventListener(
        'abort',
        () => deferred.reject(new DOMException('aborted', 'AbortError')),
        { once: true },
      );
      return deferred.promise;
    },
  };
  return { port, calls };
}

/** 默认是一盘「玩家执黑、轮到玩家、引擎就绪、有明确设置」的对局。 */
function contextOf(overrides: Partial<SuggestionContext> = {}): SuggestionContext {
  return {
    gameId: 'game-1',
    moves: Object.freeze([3, 15, 40]),
    context: Object.freeze({
      setup: DEFAULT_AI_SETUP,
      aiColor: 'white',
    }) satisfies AiMoveContext,
    phase: 'playing',
    isPlayerTurn: true,
    boardLocked: false,
    engineStatus: 'ready',
    ...overrides,
  };
}

const scopes: { stop: () => void }[] = [];

afterEach(() => {
  while (scopes.length > 0) {
    scopes.pop()?.stop();
  }
});

interface Harness {
  state: ReturnType<typeof shallowRef<SuggestionContext>>;
  session: MoveSuggestionSession;
  calls: PendingCall[];
  /** 改局面/换局等，并等 watch 生效。 */
  setContext: (next: Partial<SuggestionContext>) => Promise<void>;
  stop: () => void;
}

function mountHarness(initial: Partial<SuggestionContext> = {}): Harness {
  const { port, calls } = createFakePort();
  const state = shallowRef<SuggestionContext>(contextOf(initial));
  const scope = effectScope();
  const session = scope.run(() =>
    useMoveSuggestion({
      context: () => state.value,
      port,
    }),
  );
  if (session === undefined) {
    throw new Error('useMoveSuggestion 未创建');
  }
  const stop = () => scope.stop();
  scopes.push({ stop });
  return {
    state,
    session,
    calls,
    async setContext(next) {
      state.value = { ...state.value, ...next };
      await nextTick();
    },
    stop,
  };
}

describe('useMoveSuggestion', () => {
  it('不会自动问引擎：创建会话不发请求', () => {
    const { calls, session } = mountHarness();
    expect(calls).toHaveLength(0);
    expect(session.status.value).toBe('idle');
    expect(session.suggestion.value).toBeNull();
  });

  it('只暴露只读能力：没有任何落子/停着/保存入口', () => {
    const { session } = mountHarness();
    expect(Object.keys(session).sort()).toEqual([
      'blockedReason',
      'busy',
      'canRequest',
      'dismiss',
      'error',
      'request',
      'status',
      'suggestion',
    ]);
  });

  it('请求透传对局上下文：aiColor 是对局 AI 的颜色，不是被建议的一方', async () => {
    const { session, calls } = mountHarness();
    expect(session.canRequest.value).toBe(true);
    const pending = session.request();

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    // 玩家执黑、轮到玩家（被建议方是黑），但 aiColor 必须是机器自己的白。
    expect(call.request.context?.aiColor).toBe('white');
    expect(call.request.context?.setup).toEqual(DEFAULT_AI_SETUP);
    expect(call.request.moves).toEqual([3, 15, 40]);
    expect(session.status.value).toBe('loading');
    expect(session.busy.value).toBe(true);

    call.deferred.resolve(48);
    await expect(pending).resolves.toBe('ready');
    expect(session.status.value).toBe('ready');
    expect(session.suggestion.value?.move).toBe(48);
    expect(session.busy.value).toBe(false);
  });

  it('旧档（没有 setup）原样透传缺省上下文，不补默认设置', async () => {
    const { session, calls } = mountHarness({ context: undefined });
    const pending = session.request();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.request.context).toBeUndefined();
    // 线上不出现 setup/aiColor 的断言在 suggestionClient.test.ts（那里保留真请求体）。
    calls[0]!.deferred.resolve(22);
    await expect(pending).resolves.toBe('ready');
  });

  it('建议停一手是合法结果：status 为 ready 且 move 为 null', async () => {
    const { session, calls } = mountHarness();
    const pending = session.request();
    calls[0]!.deferred.resolve(null);
    await expect(pending).resolves.toBe('ready');
    expect(session.suggestion.value).not.toBeNull();
    expect(session.suggestion.value?.move).toBeNull();
    expect(session.error.value).toBeNull();
  });

  it('局面一变，已显示的建议立刻作废', async () => {
    const { session, calls, setContext } = mountHarness();
    const pending = session.request();
    calls[0]!.deferred.resolve(48);
    await pending;
    expect(session.suggestion.value?.move).toBe(48);

    await setContext({ moves: Object.freeze([...contextOf().moves, 48]) });
    expect(session.suggestion.value).toBeNull();
    expect(session.status.value).toBe('idle');
  });

  it('局面一变，在途请求被中断且迟到结果被丢弃', async () => {
    const { session, calls, setContext } = mountHarness();
    const pending = session.request();
    const call = calls[0]!;

    await setContext({ moves: Object.freeze([...contextOf().moves, 48]) });
    expect(call.signal.aborted).toBe(true);
    expect(session.status.value).toBe('idle');

    call.deferred.resolve(200);
    await expect(pending).resolves.toBe('discarded');
    expect(session.suggestion.value).toBeNull();
    expect(session.status.value).toBe('idle');
  });

  it('换局（手数相同）也让旧建议失效', async () => {
    const { session, calls, setContext } = mountHarness();
    const pending = session.request();
    calls[0]!.deferred.resolve(48);
    await pending;

    await setContext({ gameId: 'game-2' });
    expect(session.suggestion.value).toBeNull();
  });

  it('对局设置变化也让旧建议失效', async () => {
    const { session, calls, setContext } = mountHarness();
    const pending = session.request();
    calls[0]!.deferred.resolve(48);
    await pending;

    await setContext({
      context: Object.freeze({ setup: Object.freeze({ handicap: 0, komi: 6.5 }), aiColor: 'white' }),
    });
    expect(session.suggestion.value).toBeNull();
  });

  it.each([
    ['对局已结束', { phase: 'finished' as const }, 'not-playing'],
    ['已确认数子', { phase: 'confirmed' as const }, 'not-playing'],
    ['已认输', { phase: 'resigned' as const }, 'not-playing'],
    ['轮到 KataGo', { isPlayerTurn: false }, 'ai-turn'],
    ['引擎加载中', { engineStatus: 'initializing' as const }, 'engine-unavailable'],
    ['引擎不可用', { engineStatus: 'unavailable' as const }, 'engine-unavailable'],
    ['棋盘被锁', { boardLocked: true }, 'board-locked'],
  ])('%s时不能请求，也不会发给引擎', async (_name, overrides, reason) => {
    const { session, calls } = mountHarness(overrides);
    expect(session.canRequest.value).toBe(false);
    expect(session.blockedReason.value).toBe(reason);
    await expect(session.request()).resolves.toBe('blocked');
    expect(calls).toHaveLength(0);
  });

  it('着手数到上限时不再请求', () => {
    const moves = Object.freeze(Array.from({ length: MAX_SUGGESTION_MOVES }, () => 0));
    const { session } = mountHarness({ moves });
    expect(session.blockedReason.value).toBe('history-too-long');
    expect(session.canRequest.value).toBe(false);
  });

  it('并发请求：新请求直接取代在途请求，旧结果不会覆盖新的', async () => {
    const { session, calls } = mountHarness();
    const first = session.request();
    const firstCall = calls[0]!;
    const second = session.request();
    const secondCall = calls[1]!;

    expect(calls).toHaveLength(2);
    expect(firstCall.signal.aborted).toBe(true);
    await expect(first).resolves.toBe('discarded');
    expect(session.status.value).toBe('loading');

    // 迟到的旧结果也必须被丢弃。
    firstCall.deferred.resolve(11);
    secondCall.deferred.resolve(60);
    await expect(second).resolves.toBe('ready');
    expect(session.suggestion.value?.move).toBe(60);
  });

  it('按钮在思考中不可点（canRequest 为 false，文案改为思考中）', async () => {
    const { session, calls } = mountHarness();
    const pending = session.request();
    expect(session.busy.value).toBe(true);
    expect(session.canRequest.value).toBe(false);
    calls[0]!.deferred.resolve(12);
    await pending;
    expect(session.canRequest.value).toBe(true);
  });

  it('引擎忙等失败进入可重试的错误态，重试成功后清空错误', async () => {
    const { session, calls } = mountHarness();
    const failed = session.request();
    calls[0]!.deferred.reject(
      new KataGoApiError('ENGINE_BUSY', 'KataGo 正在处理上一手，请稍后重试。'),
    );
    await expect(failed).resolves.toBe('error');
    expect(session.status.value).toBe('error');
    expect(session.error.value?.code).toBe('ENGINE_BUSY');
    expect(session.canRequest.value).toBe(true);
    expect(session.suggestion.value).toBeNull();

    const retried = session.request();
    calls[1]!.deferred.resolve(77);
    await expect(retried).resolves.toBe('ready');
    expect(session.error.value).toBeNull();
    expect(session.suggestion.value?.move).toBe(77);
  });

  it('未知异常也收敛成可读错误，不向调用方抛出', async () => {
    const { session, calls } = mountHarness();
    const pending = session.request();
    calls[0]!.deferred.reject(new Error('boom'));
    await expect(pending).resolves.toBe('error');
    expect(session.error.value?.code).toBe('UNKNOWN_ERROR');
    expect(session.error.value?.message).not.toBe('');
  });

  it('收起建议会中断在途请求', async () => {
    const { session, calls } = mountHarness();
    const pending = session.request();
    const call = calls[0]!;
    session.dismiss();
    expect(call.signal.aborted).toBe(true);
    await expect(pending).resolves.toBe('discarded');
    expect(session.status.value).toBe('idle');
  });

  it('作用域销毁时中断在途请求', async () => {
    const { session, calls, stop } = mountHarness();
    const pending = session.request();
    const call = calls[0]!;
    stop();
    expect(call.signal.aborted).toBe(true);
    await expect(pending).resolves.toBe('discarded');
    expect(session.suggestion.value).toBeNull();
  });

  it('局面指纹区分棋局、设置与旧档', () => {
    const base = contextOf();
    expect(suggestionPositionKey(base)).toContain('game-1|0/7.5/white|3:3,15,40');
    expect(suggestionPositionKey({ ...base, gameId: null })).not.toBe(suggestionPositionKey(base));
    expect(suggestionPositionKey({ ...base, context: undefined })).toContain('legacy');
    expect(suggestionPositionKey({ ...base, moves: Object.freeze([3, 15]) })).not.toBe(
      suggestionPositionKey(base),
    );
  });
});
