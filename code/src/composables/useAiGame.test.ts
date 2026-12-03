import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import {
  GamesApiError,
  type GameRecord,
  type GameSnapshot,
  type GamesAdapter,
} from '../api/gamesClient';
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

interface SaveCallRecord {
  id: string;
  revision: number;
  snapshot: GameSnapshot;
  signal: AbortSignal | undefined;
}

function createFakeGamesAdapter(initialRecords: GameRecord[] = []) {
  const store = new Map<string, GameRecord>(initialRecords.map((r) => [r.id, r]));
  let idSeq = initialRecords.length;
  const saveCalls: SaveCallRecord[] = [];
  const createCalls: { playerColor: string; level: string }[] = [];
  let nextSaveError: Error | null = null;
  let pendingSaveDeferred: Deferred<GameRecord> | null = null;
  let deferNextSave = false;

  const adapter: GamesAdapter = {
    async listGames({ filter, limit, offset }) {
      const filtered = [...store.values()].filter((r) => {
        if (filter === 'archived') return r.archived;
        if (r.archived) return false;
        const finished = r.snapshot.result === 'resigned' || r.snapshot.result === 'scored';
        return filter === 'finished' ? finished : !finished;
      });
      return { games: filtered.slice(offset, offset + limit), total: filtered.length };
    },
    async createGame({ playerColor, level }) {
      createCalls.push({ playerColor, level });
      idSeq += 1;
      const id = `game-${idSeq}`;
      const now = new Date(Date.UTC(2026, 11, 3, 10, idSeq, 0)).toISOString();
      const record: GameRecord = {
        id,
        revision: 0,
        title: `人机对局 #${idSeq}`,
        archived: false,
        createdAt: now,
        updatedAt: now,
        playerColor,
        level,
        snapshot: { moves: [], dead: [], result: null },
      };
      store.set(id, record);
      return record;
    },
    async getGame(id) {
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '棋局不存在', { httpStatus: 404 });
      }
      return found;
    },
    async saveSnapshot(id, revision, snapshot, signal) {
      saveCalls.push({
        id,
        revision,
        snapshot: { moves: [...snapshot.moves], dead: [...snapshot.dead], result: snapshot.result },
        signal,
      });
      if (deferNextSave) {
        deferNextSave = false;
        pendingSaveDeferred = createDeferred<GameRecord>();
        return pendingSaveDeferred.promise;
      }
      if (nextSaveError !== null) {
        const err = nextSaveError;
        nextSaveError = null;
        throw err;
      }
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '棋局不存在', { httpStatus: 404 });
      }
      if (found.revision !== revision) {
        throw new GamesApiError('REVISION_CONFLICT', '其他标签页已写入更新版本', {
          httpStatus: 409,
          isConflict: true,
        });
      }
      const next: GameRecord = {
        ...found,
        revision: found.revision + 1,
        updatedAt: new Date().toISOString(),
        snapshot: {
          moves: [...snapshot.moves],
          dead: [...snapshot.dead],
          result: snapshot.result,
        },
      };
      store.set(id, next);
      return next;
    },
    async patchGame(id, input) {
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '棋局不存在', { httpStatus: 404 });
      }
      if (found.revision !== input.revision) {
        throw new GamesApiError('REVISION_CONFLICT', '修订冲突', {
          httpStatus: 409,
          isConflict: true,
        });
      }
      const next: GameRecord = {
        ...found,
        revision: found.revision + 1,
        title: input.title ?? found.title,
        archived: input.archived ?? found.archived,
      };
      store.set(id, next);
      return next;
    },
  };

  return {
    adapter,
    store,
    saveCalls,
    createCalls,
    failNextSave(error: Error) {
      nextSaveError = error;
    },
    holdNextSave() {
      deferNextSave = true;
    },
    resolveHeldSave(id: string, snapshot: GameSnapshot) {
      const found = store.get(id)!;
      const next: GameRecord = { ...found, revision: found.revision + 1, snapshot };
      store.set(id, next);
      pendingSaveDeferred?.resolve(next);
      pendingSaveDeferred = null;
      return next;
    },
    rejectHeldSave(error: Error) {
      pendingSaveDeferred?.reject(error);
      pendingSaveDeferred = null;
    },
    simulateExternalWrite(id: string, snapshot: GameSnapshot) {
      const found = store.get(id)!;
      const next: GameRecord = { ...found, revision: found.revision + 1, snapshot };
      store.set(id, next);
      return next;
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
  await Promise.resolve();
  await Promise.resolve();
}

describe('useAiGame 基础回合与执子切换（无存档模式兼容）', () => {
  it('玩家执黑：落子后锁定棋盘，AI 返回合法着法后解锁并恢复玩家回合', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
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
      persistenceEnabled: false,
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
    expect(game.canUndo.value).toBe(false);
    expect(game.undo()).toBe(false);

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
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    game.place(D16);
    const firstCall = fake.moveCalls[0];
    expect(firstCall?.signal?.aborted).toBe(false);

    expect(game.undo()).toBe(true);
    expect(firstCall?.signal?.aborted).toBe(true);
    expect(game.isAiThinking.value).toBe(false);
    expect(game.moves.value).toEqual([]);
    expect(game.board.value[D16]).toBeNull();

    firstCall?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.moves.value).toEqual([]);
    expect(game.board.value[Q16]).toBeNull();
    expect(game.isPlayerTurn.value).toBe(true);
  });

  it('AI 思考中重开或认输：中止请求并忽略迟到响应与迟到错误', async () => {
    const fake = createFakeAdapter({ status: 'ready', humanReady: true });
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    game.place(D16);
    const call1 = fake.moveCalls[0];
    game.restart({ playerColor: 'black' });
    expect(call1?.signal?.aborted).toBe(true);

    call1?.deferred.reject(new KataGoApiError('ENGINE_TIMEOUT', '超时'));
    await flushMicrotasks();
    expect(game.errorInfo.value).toBeNull();
    expect(game.aiTurnStatus.value).toBe('idle');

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
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    game.place(D16);
    fake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    game.place(D4);
    fake.moveCalls[1]?.deferred.resolve(Q4);
    await flushMicrotasks();

    expect(game.moves.value).toEqual([D16, Q16, D4, Q4]);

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
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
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
    const game = createSession({
      adapter: fake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    game.place(D16);
    fake.moveCalls[0]?.deferred.reject(new KataGoApiError('ENGINE_TIMEOUT', '思考超时'));
    await flushMicrotasks();

    expect(game.aiTurnStatus.value).toBe('error');
    expect(game.canRetryMove.value).toBe(true);
    expect(game.board.value[D16]).toBe('black');

    void game.retryMove();
    fake.moveCalls[1]?.deferred.resolve(D16);
    await flushMicrotasks();
    expect(game.aiTurnStatus.value).toBe('error');
    expect(game.errorInfo.value?.code).toBe('ILLEGAL_AI_MOVE');
    expect(game.moves.value).toEqual([D16]);

    void game.retryMove();
    fake.moveCalls[2]?.deferred.resolve(Q16);
    await flushMicrotasks();
    expect(game.aiTurnStatus.value).toBe('idle');
    expect(game.board.value[Q16]).toBe('white');
    expect(game.isPlayerTurn.value).toBe(true);
  });

  it('humanReady 为 false 时默认挑战且拒绝切换 Human 档，已开始对局不静默替换档位', async () => {
    const challengeOnlyFake = createFakeAdapter({ status: 'ready', humanReady: false });
    const challengeGame = createSession({
      adapter: challengeOnlyFake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await challengeGame.checkHealth();

    expect(challengeGame.humanReady.value).toBe(false);
    expect(challengeGame.level.value).toBe('challenge');
    challengeGame.setLevel('beginner');
    expect(challengeGame.level.value).toBe('challenge');

    const midGameFake = createFakeAdapter({ status: 'ready', humanReady: true });
    const midGame = createSession({
      adapter: midGameFake.adapter,
      persistenceEnabled: false,
      autoCheckHealth: false,
    });
    await midGame.checkHealth();

    expect(midGame.place(D16)).toEqual({ ok: true });
    midGameFake.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    midGameFake.setHealth({ status: 'ready', humanReady: false });
    await midGame.checkHealth();

    expect(midGame.level.value).toBe('practice');
    expect(midGame.isCurrentLevelAvailable.value).toBe(false);
    expect(midGame.isBoardLocked.value).toBe(true);
    expect(midGame.errorInfo.value?.code).toBe('HUMAN_LEVEL_UNAVAILABLE');
  });
});

describe('useAiGame 多局持久化、串行存档、中断恢复与 409 冲突', () => {
  it('进入会话不自动建空局；显式 createNewGame 才建独立记录，先保存玩家手再请求 AI，AI 响应后再保存', async () => {
    const katago = createFakeAdapter({ status: 'ready', humanReady: true });
    const games = createFakeGamesAdapter();
    const game = createSession({
      adapter: katago.adapter,
      gamesAdapter: games.adapter,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    // 未点新局前不发 POST，落子返回 no-game
    expect(games.createCalls).toHaveLength(0);
    expect(game.activeGameId.value).toBeNull();
    expect(game.place(D16)).toEqual({ ok: false, reason: 'no-game' });

    // 显式创建新局
    const created = await game.createNewGame({ playerColor: 'black', level: 'practice' });
    expect(created?.id).toBe('game-1');
    expect(games.createCalls).toHaveLength(1);
    expect(game.gameRevision.value).toBe(0);

    // 暂停第一次保存，验证「先保存玩家手，再请求 AI」
    games.holdNextSave();
    expect(game.place(D16)).toEqual({ ok: true });
    expect(game.saveStatus.value).toBe('saving');
    expect(games.saveCalls).toHaveLength(1);
    expect(games.saveCalls[0]).toMatchObject({
      id: 'game-1',
      revision: 0,
      snapshot: { moves: [D16], dead: [], result: null },
    });
    // 玩家手尚未落库前，绝不请求 AI
    expect(katago.moveCalls).toHaveLength(0);

    // 玩家手保存成功，拿到 revision=1 后才请求 AI
    games.resolveHeldSave('game-1', { moves: [D16], dead: [], result: null });
    await flushMicrotasks();
    expect(game.gameRevision.value).toBe(1);
    expect(game.saveStatus.value).toBe('saved');
    expect(katago.moveCalls).toHaveLength(1);
    expect(katago.moveCalls[0]?.moves).toEqual([D16]);

    // AI 返回应手后再次用 revision=1 串行保存
    katago.moveCalls[0]?.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(games.saveCalls).toHaveLength(2);
    expect(games.saveCalls[1]).toMatchObject({
      id: 'game-1',
      revision: 1,
      snapshot: { moves: [D16, Q16], dead: [], result: null },
    });
    expect(game.gameRevision.value).toBe(2);
    expect(game.moves.value).toEqual([D16, Q16]);
  });

  it('打开停在 AI 回合的存档后才恢复 AI 计算；切局/退出防串写', async () => {
    const interruptedGame: GameRecord = {
      id: 'game-a',
      revision: 3,
      title: '中断局 A',
      archived: false,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T10:05:00.000Z',
      playerColor: 'black',
      level: 'practice',
      snapshot: { moves: [D16], dead: [], result: null }, // 奇数手，轮到白方 AI
    };
    const otherGame: GameRecord = {
      id: 'game-b',
      revision: 2,
      title: '另一局 B',
      archived: false,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T10:06:00.000Z',
      playerColor: 'black',
      level: 'challenge',
      snapshot: { moves: [D4, Q4], dead: [], result: null }, // 偶数手，轮到玩家
    };

    const katago = createFakeAdapter({ status: 'ready', humanReady: true });
    const games = createFakeGamesAdapter([interruptedGame, otherGame]);
    const game = createSession({
      adapter: katago.adapter,
      gamesAdapter: games.adapter,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    // 未打开任何局时不会自动为后台存档触发 AI
    expect(katago.moveCalls).toHaveLength(0);

    // 打开停在 AI 回合的 A 局 -> 自动恢复 AI 计算
    await game.openGame('game-a');
    expect(game.activeGameId.value).toBe('game-a');
    expect(game.moves.value).toEqual([D16]);
    expect(katago.moveCalls).toHaveLength(1);
    const callForA = katago.moveCalls[0]!;

    // 在 A 局 AI 思考中途切换到 B 局 -> 中止 A 局 AI，且迟到响应绝不串写到 B 局
    await game.openGame('game-b');
    expect(callForA.signal?.aborted).toBe(true);
    expect(game.activeGameId.value).toBe('game-b');
    expect(game.moves.value).toEqual([D4, Q4]);

    callForA.deferred.resolve(Q16);
    await flushMicrotasks();

    expect(game.activeGameId.value).toBe('game-b');
    expect(game.moves.value).toEqual([D4, Q4]);
    expect(games.saveCalls).toHaveLength(0);
  });

  it('409 修订冲突时不覆盖服务器进度，锁定写入并在 reloadGame 后恢复最新局面', async () => {
    const katago = createFakeAdapter({ status: 'ready', humanReady: true });
    const games = createFakeGamesAdapter();
    const game = createSession({
      adapter: katago.adapter,
      gamesAdapter: games.adapter,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    await game.createNewGame({ playerColor: 'black', level: 'practice' });

    // 另一标签页先把这盘棋推进到 revision=1（走了 D4, Q4）
    games.simulateExternalWrite('game-1', { moves: [D4, Q4], dead: [], result: null });

    // 本标签页仍持有 revision=0，落子 D16 提交 PUT -> 409 冲突
    expect(game.place(D16)).toEqual({ ok: true });
    await flushMicrotasks();

    expect(game.saveStatus.value).toBe('conflict');
    expect(game.isConflict.value).toBe(true);
    expect(game.saveError.value?.isConflict).toBe(true);
    // 冲突后不得触发 AI，也不得再继续落子
    expect(katago.moveCalls).toHaveLength(0);
    expect(game.place(Q16)).toEqual({ ok: false, reason: 'conflict' });
    // 服务器上另一标签页的进度完好无损
    expect(games.store.get('game-1')?.snapshot.moves).toEqual([D4, Q4]);

    // 点击重新载入同步最新局面
    await game.reloadGame();
    expect(game.isConflict.value).toBe(false);
    expect(game.saveStatus.value).toBe('saved');
    expect(game.gameRevision.value).toBe(1);
    expect(game.moves.value).toEqual([D4, Q4]);
  });

  it('保存失败可见且支持 retrySave 重试成功后再继续 AI 应手', async () => {
    const katago = createFakeAdapter({ status: 'ready', humanReady: true });
    const games = createFakeGamesAdapter();
    const game = createSession({
      adapter: katago.adapter,
      gamesAdapter: games.adapter,
      autoCheckHealth: false,
    });
    await game.checkHealth();
    await game.createNewGame({ playerColor: 'black', level: 'practice' });

    games.failNextSave(new GamesApiError('NETWORK_ERROR', '网络临时中断', { retryable: true }));
    expect(game.place(D16)).toEqual({ ok: true });
    await flushMicrotasks();

    expect(game.saveStatus.value).toBe('error');
    expect(game.canRetrySave.value).toBe(true);
    expect(game.hasUnsavedChanges.value).toBe(true);
    expect(katago.moveCalls).toHaveLength(0);

    const retried = await game.retrySave();
    expect(retried).toBe(true);
    expect(game.saveStatus.value).toBe('saved');
    expect(game.gameRevision.value).toBe(1);
    expect(katago.moveCalls).toHaveLength(1);
  });

  it('计分草稿（连续双停 + 死子标记 + result=null）与确认数子（result=scored）及认输（result=resigned）均可往返恢复', async () => {
    const katago = createFakeAdapter({ status: 'ready', humanReady: true });
    const games = createFakeGamesAdapter([
      {
        id: 'game-draft',
        revision: 4,
        title: '计分草稿局',
        archived: false,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:10:00.000Z',
        playerColor: 'black',
        level: 'practice',
        snapshot: { moves: [D16, Q16, null, null], dead: [Q16], result: null },
      },
      {
        id: 'game-resigned',
        revision: 2,
        title: '认输结束局',
        archived: false,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:11:00.000Z',
        playerColor: 'white',
        level: 'challenge',
        snapshot: { moves: [D16, Q16], dead: [], result: 'resigned' },
      },
    ]);

    const game = createSession({
      adapter: katago.adapter,
      gamesAdapter: games.adapter,
      autoCheckHealth: false,
    });
    await game.checkHealth();

    // 打开计分草稿：恢复 finished 阶段和死子，且不触发 AI
    await game.openGame('game-draft');
    expect(game.phase.value).toBe('finished');
    expect(game.deadCount.value).toBe(1);
    expect(game.dead.value.has(Q16)).toBe(true);
    expect(katago.moveCalls).toHaveLength(0);

    // 确认数子 -> 持久化 result='scored'
    expect(game.confirmScoring()).toBe(true);
    await flushMicrotasks();
    expect(games.store.get('game-draft')?.snapshot.result).toBe('scored');

    // 打开已认输局 -> 只读查看盘面，玩家固定为认输方（white）
    await game.openGame('game-resigned');
    expect(game.phase.value).toBe('resigned');
    expect(game.resignedBy.value).toBe('white');
    expect(game.isBoardLocked.value).toBe(true);
    expect(game.board.value[D16]).toBe('black');
    expect(game.board.value[Q16]).toBe('white');
    expect(katago.moveCalls).toHaveLength(0);
  });
});
