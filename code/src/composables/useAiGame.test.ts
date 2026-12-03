import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import {
  KataGoApiError,
  type AiLevel,
  type KataGoAdapter,
  type KataGoHealthResult,
} from '../api/katagoClient';
import { BOARD_SIZE } from '../domain/board';
import { useAiGame, type AiGameSession, type UseAiGameOptions } from './useAiGame';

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

interface PendingMoveCall {
  moves: readonly (number | null)[];
  level: AiLevel;
  signal: AbortSignal | undefined;
  deferred: Deferred<number | null>;
}

function createFakeAdapter(
  initialHealth: KataGoHealthResult = { status: 'ready', humanReady: true },
) {
  let healthResult: KataGoHealthResult = initialHealth;
  const moveCalls: PendingMoveCall[] = [];
  let healthCalls = 0;

  const adapter: KataGoAdapter = {
    async checkHealth() {
      healthCalls += 1;
      return healthResult;
    },
    requestMove(moves, level, signal) {
      const deferred = createDeferred<number | null>();
      const call: PendingMoveCall = { moves: [...moves], level, signal, deferred };
      moveCalls.push(call);
      return deferred.promise;
    },
  };

  return {
    adapter,
    moveCalls,
    getHealthCalls: () => healthCalls,
    setHealth(next: KataGoHealthResult) {
      healthResult = next;
    },
  };
}

const scopes: ReturnType<typeof effectScope>[] = [];

function createSession(options: UseAiGameOptions): AiGameSession {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useAiGame(options));
  if (created === undefined) {
    throw new Error('useAiGame 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

const at = (row: number, col: number) => row * BOARD_SIZE + col;
const D16 = at(3, 3);
const Q16 = at(3, 15);
const D4 = at(15, 3);
const Q4 = at(15, 15);

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('useAiGame 基础回合与执子切换', () => {
  it('玩家执黑：落子后锁定棋盘，AI 返回合法着法后解锁并恢复玩家回合', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    expect(game.engineStatus.value).toBe('ready');
    expect(game.humanReady.value).toBe(true);
    expect(game.level.value).toBe('practice');
    expect(game.isPlayerTurn.value).toBe(true);
    expect(game.isBoardLocked.value).toBe(false);

    expect(game.place(D16)).toEqual({ ok: true });
    expect(game.board.value[D16]).toBe('black');
    expect(game.isAiThinking.value).toBe(true);
    expect(game.isBoardLocked.value).toBe(true);
    // AI 思考时禁止重复落子与停一手。
    expect(game.place(Q16)).toEqual({ ok: false, reason: 'locked' });
    expect(game.pass()).toEqual({ ok: false, reason: 'locked' });

    expect(fake.moveCalls).toHaveLength(1);
    expect(fake.moveCalls[0]?.moves).toEqual([D16]);
    expect(fake.moveCalls[0]?.level).toBe('practice');

    fake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.isAiThinking.value).toBe(false);
    expect(game.isBoardLocked.value).toBe(false);
    expect(game.board.value[Q16]).toBe('white');
    expect(game.moves.value).toEqual([D16, Q16]);
    expect(game.isPlayerTurn.value).toBe(true);
  });

  it('玩家执白：AI 自动先下黑第 1 手；此时不可悔棋到 AI 之前', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({
      adapter: fake.adapter,
      initialPlayerColor: 'white',
      initialLevel: 'beginner',
      autoCheckHealth: false,
    });
    await game.checkHealth();

    expect(game.isAiThinking.value).toBe(true);
    expect(game.canUndo.value).toBe(false);
    expect(fake.moveCalls).toHaveLength(1);
    expect(fake.moveCalls[0]?.moves).toEqual([]);
    expect(fake.moveCalls[0]?.level).toBe('beginner');

    fake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.board.value[Q16]).toBe('black');
    expect(game.isPlayerTurn.value).toBe(true);
    // AI 执黑先手第 1 手之后仍无玩家决策点，不可悔棋。
    expect(game.canUndo.value).toBe(false);
    expect(game.undo()).toBe(false);

    // 玩家走白第 2 手后，悔棋退回白第 2 手之前（保留 AI 黑第 1 手）。
    expect(game.place(D16)).toEqual({ ok: true });
    expect(game.canUndo.value).toBe(true);
    expect(game.undo()).toBe(true);
    expect(game.moves.value).toEqual([Q16]);
    expect(game.board.value[D16]).toBeNull();
    expect(game.board.value[Q16]).toBe('black');
    expect(game.isPlayerTurn.value).toBe(true);
    expect(game.canUndo.value).toBe(false);
  });
});

describe('useAiGame 状态竞态：取消与拒绝过期应手', () => {
  it('AI 思考中悔棋：中止在途请求并退回玩家上一决策点，迟到应手绝不落盘', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    game.place(D16);
    const firstCall = fake.moveCalls[0];
    expect(firstCall?.signal?.aborted).toBe(false);

    // 玩家在 AI 思考中悔棋。
    expect(game.undo()).toBe(true);
    expect(firstCall?.signal?.aborted).toBe(true);
    expect(game.isAiThinking.value).toBe(false);
    expect(game.moves.value).toEqual([]);
    expect(game.board.value[D16]).toBeNull();

    // 即使旧请求忽略 signal 晚些 resolve，也不得污染盘面。
    firstCall?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.moves.value).toEqual([]);
    expect(game.board.value[Q16]).toBeNull();
    expect(game.isPlayerTurn.value).toBe(true);
  });

  it('AI 思考中重开或认输：中止请求并忽略迟到响应与迟到错误', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    game.place(D16);
    const call1 = fake.moveCalls[0];
    game.restart({ playerColor: 'black' });
    expect(call1?.signal?.aborted).toBe(true);

    // 旧请求迟到报错，不应影响新局。
    call1?.deferred.reject(new KataGoApiError('ENGINE_TIMEOUT', '超时'));
    await flushMicrotasks();
    expect(game.errorInfo.value).toBeNull();
    expect(game.aiTurnStatus.value).toBe('idle');

    // 新局落子后认输，再迟到返回应手，也不得改盘面。
    game.place(D4);
    const call2 = fake.moveCalls[1];
    expect(game.resign()).toBe(true);
    expect(call2?.signal?.aborted).toBe(true);
    expect(game.phase.value).toBe('resigned');

    call2?.deferred.resolve(Q4);
    await flushMicrotasks();
    expect(game.board.value[Q4]).toBeNull();
    expect(game.phase.value).toBe('resigned');
  });

  it('悔棋退两步：AI 已应手后悔棋，退到玩家上一手之前', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    game.place(D16);
    fake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    game.place(D4);
    fake.moveCalls[1]?.deferred.resolve(Q4);
    await flushMicrotasks();

    expect(game.moves.value).toEqual([D16, Q16, D4, Q4]);

    // 悔棋退回玩家第 3 手（D4）之前。
    expect(game.undo()).toBe(true);
    expect(game.moves.value).toEqual([D16, Q16]);
    expect(game.board.value[D4]).toBeNull();
    expect(game.board.value[Q4]).toBeNull();
    expect(game.isPlayerTurn.value).toBe(true);
  });
});

describe('useAiGame 停着数子、异常重试与服务不可用', () => {
  it('玩家停一手 -> AI 停一手 -> 进入手动标死与确认数子', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    game.place(D16);
    fake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.pass()).toEqual({ ok: true });
    fake.moveCalls[1]?.deferred.resolve(null);
    await flushMicrotasks();

    expect(game.phase.value).toBe('finished');
    expect(game.canMarkDead.value).toBe(true);
    expect(game.toggleDead(Q16)).toBe(true);
    expect(game.deadCount.value).toBe(1);
    expect(game.confirmScoring()).toBe(true);
    expect(game.phase.value).toBe('confirmed');
  });

  it('AI 应手失败或返回非法点时保留盘面并允许重试', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    game.place(D16);
    fake.moveCalls[0]?.deferred.reject(new KataGoApiError('ENGINE_TIMEOUT', '思考超时'));
    await flushMicrotasks();

    expect(game.aiTurnStatus.value).toBe('error');
    expect(game.canRetryMove.value).toBe(true);
    expect(game.board.value[D16]).toBe('black');

    // 重试时若返回已被占的点（D16），应拒绝落盘并保持可重试。
    void game.retryMove();
    fake.moveCalls[1]?.deferred.resolve(D16);
    await flushMicrotasks();
    expect(game.aiTurnStatus.value).toBe('error');
    expect(game.errorInfo.value?.code).toBe('ILLEGAL_AI_MOVE');
    expect(game.moves.value).toEqual([D16]);

    // 再次重试返回合法点 Q16，恢复正常。
    void game.retryMove();
    fake.moveCalls[2]?.deferred.resolve(Q16);
    await flushMicrotasks();
    expect(game.aiTurnStatus.value).toBe('idle');
    expect(game.board.value[Q16]).toBe('white');
    expect(game.isPlayerTurn.value).toBe(true);
  });

  it('引擎不可用或初始化中时锁定棋盘，重新检查就绪后可继续', async () => {
    const fake = createFakeAdapter({
      status: 'initializing',
      humanReady: false,
      message: '正在加载权重',
    });
    const game = createSession({ adapter: fake.adapter, autoCheckHealth: false });
    await game.checkHealth();

    expect(game.engineStatus.value).toBe('initializing');
    expect(game.isBoardLocked.value).toBe(true);
    expect(game.canRetryHealth.value).toBe(true);
    expect(game.place(D16)).toEqual({ ok: false, reason: 'engine-unavailable' });

    fake.setHealth({ status: 'ready', humanReady: true });
    await game.checkHealth();
    expect(game.engineStatus.value).toBe('ready');
    expect(game.level.value).toBe('practice');
    expect(game.isBoardLocked.value).toBe(false);
    expect(game.place(D16)).toEqual({ ok: true });
  });

  it('humanReady 为 false 时默认挑战且拒绝切换 Human 档，已开始对局不静默替换档位', async () => {
    // 1. 新局准备阶段：humanReady=false 时默认选「挑战」，且不可切换到入门/练习/进阶。
    const challengeOnlyFake = createFakeAdapter({ status: 'ready', humanReady: false });
    const challengeGame = createSession({
      adapter: challengeOnlyFake.adapter,
      autoCheckHealth: false,
    });
    await challengeGame.checkHealth();

    expect(challengeGame.humanReady.value).toBe(false);
    expect(challengeGame.level.value).toBe('challenge');
    expect(challengeGame.isCurrentLevelAvailable.value).toBe(true);

    challengeGame.setLevel('beginner');
    expect(challengeGame.level.value).toBe('challenge');
    challengeGame.restart({ level: 'advanced' });
    expect(challengeGame.level.value).toBe('challenge');

    expect(challengeGame.place(D16)).toEqual({ ok: true });
    expect(challengeOnlyFake.moveCalls[0]?.level).toBe('challenge');

    // 2. 已开始的 Human 档对局：中途健康检查变为 humanReady=false 时，绝不静默替换成 challenge。
    const midGameFake = createFakeAdapter({ status: 'ready', humanReady: true });
    const midGame = createSession({ adapter: midGameFake.adapter, autoCheckHealth: false });
    await midGame.checkHealth();

    expect(midGame.level.value).toBe('practice');
    expect(midGame.place(D16)).toEqual({ ok: true });
    midGameFake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();
    expect(midGame.moves.value).toEqual([D16, Q16]);

    midGameFake.setHealth({ status: 'ready', humanReady: false });
    await midGame.checkHealth();

    expect(midGame.level.value).toBe('practice');
    expect(midGame.isCurrentLevelAvailable.value).toBe(false);
    expect(midGame.isBoardLocked.value).toBe(true);
    expect(midGame.errorInfo.value?.code).toBe('HUMAN_LEVEL_UNAVAILABLE');
    expect(midGame.place(D4)).toEqual({ ok: false, reason: 'level-unavailable' });
    expect(midGameFake.moveCalls).toHaveLength(1);
    expect(midGame.moves.value).toEqual([D16, Q16]);

    // 显式重开后，会自动落到可用的「挑战」档并清空盘面。
    midGame.restart({ level: 'challenge' });
    expect(midGame.level.value).toBe('challenge');
    expect(midGame.isCurrentLevelAvailable.value).toBe(true);
    expect(midGame.moves.value).toEqual([]);
    expect(midGame.place(D4)).toEqual({ ok: true });
    expect(midGameFake.moveCalls[1]?.level).toBe('challenge');
  });
});
