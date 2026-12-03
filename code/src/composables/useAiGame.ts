/**
 * 人机对局会话：在 `useRuleGame` 的规则与数子能力之上，管理执子方、引擎档位、
 * 异步 KataGo 应手请求、取消与过期应手拦截、悔棋退到上一玩家决策点与认输。
 *
 * 核心不变量：
 * - `moveHistory` 与 `rule` 栈严格同步：每一步有效落子或停着都对应历史里的一项。
 * - 任何状态变更（悔棋、重开、认输、销毁）都先递增 `sessionVersion` 并中止在途请求，
 *   迟到响应与迟到报错绝不写入当前局面。
 * - AI 回合期间棋盘锁定，禁止重复落子或停着；AI 返回着法仍经 `useRuleGame` 规则校验。
 * - 悔棋始终退回最后一个玩家动作之前；若玩家尚未走过一手（含 AI 执黑先手第 1 手后），
 *   不可悔棋。
 */

import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

import {
  createKataGoAdapter,
  isAbortError,
  KataGoApiError,
  type AiLevel,
  type KataGoAdapter,
} from '../api/katagoClient';
import type { Board, Color, Move } from '../domain/board';
import type { RuleAction } from '../domain/rules';
import { defaultAiLevel, isAiLevelAvailable } from '../ui/aiLevels';
import { failureMessage, type AreaScore, type RulePhase } from '../ui/rulePresentation';
import { useRuleGame, type RuleOutcome } from './useRuleGame';

export type AiGamePhase = RulePhase | 'resigned';

export type EngineStatus = 'idle' | 'checking' | 'ready' | 'initializing' | 'unavailable';

export type AiTurnStatus = 'idle' | 'thinking' | 'error';

export type AiErrorInfo = Readonly<{
  code: string;
  message: string;
}>;

export type AiMoveOutcome =
  | RuleOutcome
  | Readonly<{
      ok: false;
      reason: 'locked' | 'resigned' | 'engine-unavailable' | 'level-unavailable';
    }>;

export interface UseAiGameOptions {
  adapter?: KataGoAdapter;
  initialPlayerColor?: Color;
  initialLevel?: AiLevel;
  /** 是否在创建会话时自动发起一次健康检查；默认 true。 */
  autoCheckHealth?: boolean;
}

export type AiGameSession = Readonly<{
  board: ComputedRef<Board>;
  numbers: ComputedRef<readonly (number | null)[]>;
  previousBoard: ComputedRef<Board | null>;
  nextColor: ComputedRef<Color>;
  captures: ComputedRef<Readonly<Record<Color, number>>>;
  actionCount: ComputedRef<number>;
  consecutivePasses: ComputedRef<number>;
  lastAction: ComputedRef<RuleAction | null>;
  lastMove: ComputedRef<Move | null>;
  moves: ComputedRef<readonly (number | null)[]>;
  phase: ComputedRef<AiGamePhase>;
  rulePhase: ComputedRef<RulePhase>;
  dead: ComputedRef<ReadonlySet<number>>;
  deadCount: ComputedRef<number>;
  score: ComputedRef<AreaScore>;
  estimate: ComputedRef<AreaScore>;
  playerColor: ComputedRef<Color>;
  aiColor: ComputedRef<Color>;
  level: ComputedRef<AiLevel>;
  humanReady: ComputedRef<boolean>;
  isCurrentLevelAvailable: ComputedRef<boolean>;
  hasStartedGame: ComputedRef<boolean>;
  engineStatus: ComputedRef<EngineStatus>;
  aiTurnStatus: ComputedRef<AiTurnStatus>;
  errorInfo: ComputedRef<AiErrorInfo | null>;
  resignedBy: ComputedRef<Color | null>;
  isPlayerTurn: ComputedRef<boolean>;
  isAiTurn: ComputedRef<boolean>;
  isAiThinking: ComputedRef<boolean>;
  isBoardLocked: ComputedRef<boolean>;
  canUndo: ComputedRef<boolean>;
  canPass: ComputedRef<boolean>;
  canResign: ComputedRef<boolean>;
  canRestart: ComputedRef<boolean>;
  canMarkDead: ComputedRef<boolean>;
  canConfirm: ComputedRef<boolean>;
  canReopen: ComputedRef<boolean>;
  canRetryMove: ComputedRef<boolean>;
  canRetryHealth: ComputedRef<boolean>;
  checkHealth: () => Promise<void>;
  place: (index: number) => AiMoveOutcome;
  pass: () => AiMoveOutcome;
  undo: () => boolean;
  resign: () => boolean;
  restart: (options?: Readonly<{ playerColor?: Color; level?: AiLevel }>) => void;
  setLevel: (next: AiLevel) => void;
  retryMove: () => Promise<void>;
  toggleDead: (index: number) => boolean;
  confirmScoring: () => boolean;
  reopenScoring: () => boolean;
  cancelPending: () => void;
}>;

export function useAiGame(options: UseAiGameOptions = {}): AiGameSession {
  const adapter = options.adapter ?? createKataGoAdapter();
  const rule = useRuleGame();

  const playerColorState = shallowRef<Color>(options.initialPlayerColor ?? 'black');
  const levelState = shallowRef<AiLevel>(options.initialLevel ?? 'practice');
  const humanReadyState = shallowRef(false);
  const engineStatusState = shallowRef<EngineStatus>('idle');
  const aiTurnStatusState = shallowRef<AiTurnStatus>('idle');
  const errorInfoState = shallowRef<AiErrorInfo | null>(null);
  const resignedByState = shallowRef<Color | null>(null);
  const moveHistoryState = shallowRef<readonly (number | null)[]>([]);

  /** 标记是否已由用户显式选定过档位（含传入 initialLevel），决定首次健康检查是否套用默认档位。 */
  let levelExplicitlySelected = options.initialLevel !== undefined;

  /** 单调递增的局面版本号：每次状态重置/悔棋/认输/重开/取消都会递增，用于拒绝过期应手。 */
  let sessionVersion = 0;
  let activeMoveController: AbortController | null = null;
  let activeHealthController: AbortController | null = null;

  const playerColor = computed(() => playerColorState.value);
  const aiColor = computed<Color>(() => (playerColorState.value === 'black' ? 'white' : 'black'));
  const level = computed(() => levelState.value);
  const humanReady = computed(() => humanReadyState.value);
  const isCurrentLevelAvailable = computed(() =>
    isAiLevelAvailable(levelState.value, humanReadyState.value),
  );
  const engineStatus = computed(() => engineStatusState.value);
  const aiTurnStatus = computed(() => aiTurnStatusState.value);
  const errorInfo = computed(() => errorInfoState.value);
  const resignedBy = computed(() => resignedByState.value);
  const moves = computed(() => moveHistoryState.value);

  const phase = computed<AiGamePhase>(() =>
    resignedByState.value !== null ? 'resigned' : rule.phase.value,
  );

  const hasStartedGame = computed(
    () =>
      rule.actionCount.value > 0 ||
      phase.value !== 'playing' ||
      aiTurnStatusState.value !== 'idle',
  );

  const isPlaying = computed(() => phase.value === 'playing');
  const isPlayerTurn = computed(
    () => isPlaying.value && rule.nextColor.value === playerColorState.value,
  );
  const isAiTurn = computed(
    () => isPlaying.value && rule.nextColor.value !== playerColorState.value,
  );
  const isAiThinking = computed(() => aiTurnStatusState.value === 'thinking');

  /**
   * 棋盘是否禁止落子：非进行中、轮到 AI、AI 思考中、服务未就绪/不可用，或当前档位不可用时均锁定。
   * 注意：数子标死阶段（finished）仍允许点棋子标死，由组件结合 `canMarkDead` 区分。
   */
  const isBoardLocked = computed(
    () =>
      !isPlaying.value ||
      !isPlayerTurn.value ||
      isAiThinking.value ||
      engineStatusState.value !== 'ready' ||
      !isCurrentLevelAvailable.value,
  );

  /**
   * 最后一个玩家行动在历史中的下标；不存在（空盘或仅 AI 执黑先手第 1 手）返回 -1。
   * 历史从黑先交替，偶数下标为黑、奇数下标为白。
   */
  const lastPlayerActionIndex = computed(() => {
    const count = moveHistoryState.value.length;
    const targetParity = playerColorState.value === 'black' ? 0 : 1;
    for (let i = count - 1; i >= 0; i -= 1) {
      if (i % 2 === targetParity) {
        return i;
      }
    }
    return -1;
  });

  const canUndo = computed(
    () => phase.value !== 'resigned' && lastPlayerActionIndex.value >= 0,
  );

  const canPass = computed(() => !isBoardLocked.value && rule.canPass.value);
  const canResign = computed(() => isPlaying.value && engineStatusState.value === 'ready');
  const canRestart = computed(
    () =>
      rule.actionCount.value > 0 ||
      resignedByState.value !== null ||
      aiTurnStatusState.value !== 'idle',
  );

  const canMarkDead = computed(() => phase.value === 'finished');
  const canConfirm = computed(() => phase.value === 'finished');
  const canReopen = computed(() => phase.value === 'confirmed');
  const canRetryMove = computed(
    () =>
      isPlaying.value &&
      isAiTurn.value &&
      engineStatusState.value === 'ready' &&
      isCurrentLevelAvailable.value &&
      aiTurnStatusState.value === 'error',
  );
  const canRetryHealth = computed(
    () =>
      engineStatusState.value === 'initializing' ||
      engineStatusState.value === 'unavailable' ||
      (engineStatusState.value === 'ready' && !isCurrentLevelAvailable.value),
  );

  function abortActiveMove(): void {
    if (activeMoveController !== null) {
      activeMoveController.abort();
      activeMoveController = null;
    }
    if (aiTurnStatusState.value === 'thinking') {
      aiTurnStatusState.value = 'idle';
    }
  }

  function abortActiveHealth(): void {
    if (activeHealthController !== null) {
      activeHealthController.abort();
      activeHealthController = null;
    }
  }

  function invalidatePendingMove(): void {
    sessionVersion += 1;
    abortActiveMove();
    aiTurnStatusState.value = 'idle';
    if (engineStatusState.value === 'ready') {
      errorInfoState.value = null;
    }
  }

  async function requestAiMoveInternal(): Promise<void> {
    if (
      !isPlaying.value ||
      !isAiTurn.value ||
      engineStatusState.value !== 'ready' ||
      !isCurrentLevelAvailable.value
    ) {
      return;
    }

    abortActiveMove();
    const requestVersion = ++sessionVersion;
    const controller = new AbortController();
    activeMoveController = controller;
    aiTurnStatusState.value = 'thinking';
    errorInfoState.value = null;

    const snapshotMoves = [...moveHistoryState.value];
    const snapshotLevel = levelState.value;

    try {
      const reply = await adapter.requestMove(snapshotMoves, snapshotLevel, controller.signal);

      // 过期或已取消的响应绝不落盘。
      if (requestVersion !== sessionVersion || controller.signal.aborted) {
        return;
      }

      activeMoveController = null;

      if (!isPlaying.value || !isAiTurn.value) {
        aiTurnStatusState.value = 'idle';
        return;
      }

      const outcome = reply === null ? rule.pass() : rule.place(reply);
      if (!outcome.ok) {
        aiTurnStatusState.value = 'error';
        errorInfoState.value = {
          code: 'ILLEGAL_AI_MOVE',
          message: `KataGo 返回的应手未通过规则校验（${failureMessage(outcome.reason, reply)}），盘面未改动，可重试应手。`,
        };
        return;
      }

      moveHistoryState.value = Object.freeze([...moveHistoryState.value, reply]);
      aiTurnStatusState.value = 'idle';
      errorInfoState.value = null;
    } catch (error) {
      if (requestVersion !== sessionVersion || controller.signal.aborted || isAbortError(error)) {
        return;
      }

      activeMoveController = null;
      aiTurnStatusState.value = 'error';
      if (error instanceof KataGoApiError) {
        if (error.code === 'SERVICE_UNAVAILABLE') {
          engineStatusState.value = 'unavailable';
        }
        errorInfoState.value = {
          code: error.code,
          message: error.message,
        };
      } else {
        errorInfoState.value = {
          code: 'UNKNOWN_ERROR',
          message: '获取 KataGo 应手失败，盘面已保留，请重试。',
        };
      }
    }
  }

  async function checkHealth(): Promise<void> {
    abortActiveHealth();
    const controller = new AbortController();
    activeHealthController = controller;
    engineStatusState.value = 'checking';
    errorInfoState.value = null;

    try {
      const result = await adapter.checkHealth(controller.signal);
      if (controller.signal.aborted || activeHealthController !== controller) {
        return;
      }
      activeHealthController = null;

      if (result.status === 'ready') {
        humanReadyState.value = result.humanReady;
        engineStatusState.value = 'ready';

        // 仅在尚未开局时，按服务能力应用默认档位或把不可用的准备态档位回退到可用档位；
        // 已开始的棋局绝不静默替换档位，而是保持原档位并在不可用时明确提示。
        if (!hasStartedGame.value) {
          if (!levelExplicitlySelected) {
            levelState.value = defaultAiLevel(result.humanReady);
          } else if (!isAiLevelAvailable(levelState.value, result.humanReady)) {
            levelState.value = defaultAiLevel(result.humanReady);
          }
        }

        if (!isCurrentLevelAvailable.value) {
          errorInfoState.value = {
            code: 'HUMAN_LEVEL_UNAVAILABLE',
            message: '当前棋局所选档位依赖的拟人模型未就绪，不能静默替换为其他档位；请重新检查服务或重新开局改选「挑战」。',
          };
          return;
        }

        errorInfoState.value = null;
        // 若当前已轮到 AI（例如玩家执白开局），就绪后立即触发应手。
        if (isPlaying.value && isAiTurn.value && aiTurnStatusState.value !== 'thinking') {
          void requestAiMoveInternal();
        }
        return;
      }

      if (result.status === 'initializing') {
        humanReadyState.value = result.humanReady;
        engineStatusState.value = 'initializing';
        errorInfoState.value = {
          code: 'ENGINE_NOT_READY',
          message: result.message,
        };
        return;
      }

      humanReadyState.value = false;
      engineStatusState.value = 'unavailable';
      errorInfoState.value = {
        code: result.code,
        message: result.message,
      };
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      activeHealthController = null;
      humanReadyState.value = false;
      engineStatusState.value = 'unavailable';
      errorInfoState.value = {
        code: 'NETWORK_ERROR',
        message: '无法连接本地 KataGo 服务，请确认服务已启动后重试。',
      };
    }
  }

  function guardPlayerAction(): AiMoveOutcome | null {
    if (phase.value === 'resigned') {
      return { ok: false, reason: 'resigned' };
    }
    if (phase.value !== 'playing') {
      return { ok: false, reason: 'finished' };
    }
    if (engineStatusState.value !== 'ready') {
      return { ok: false, reason: 'engine-unavailable' };
    }
    if (!isCurrentLevelAvailable.value) {
      return { ok: false, reason: 'level-unavailable' };
    }
    if (!isPlayerTurn.value || isAiThinking.value) {
      return { ok: false, reason: 'locked' };
    }
    return null;
  }

  function place(index: number): AiMoveOutcome {
    const blocked = guardPlayerAction();
    if (blocked !== null) {
      return blocked;
    }

    const outcome = rule.place(index);
    if (!outcome.ok) {
      return outcome;
    }

    moveHistoryState.value = Object.freeze([...moveHistoryState.value, index]);
    errorInfoState.value = null;

    if (isPlaying.value && isAiTurn.value) {
      void requestAiMoveInternal();
    }
    return { ok: true };
  }

  function pass(): AiMoveOutcome {
    const blocked = guardPlayerAction();
    if (blocked !== null) {
      return blocked;
    }

    const outcome = rule.pass();
    if (!outcome.ok) {
      return outcome;
    }

    moveHistoryState.value = Object.freeze([...moveHistoryState.value, null]);
    errorInfoState.value = null;

    // 若双方连续停着进入终局，不再请求 AI 应手。
    if (isPlaying.value && isAiTurn.value) {
      void requestAiMoveInternal();
    }
    return { ok: true };
  }

  function undo(): boolean {
    if (!canUndo.value) {
      return false;
    }

    const targetLength = lastPlayerActionIndex.value;
    const stepsToUndo = moveHistoryState.value.length - targetLength;
    if (stepsToUndo <= 0) {
      return false;
    }

    invalidatePendingMove();

    for (let i = 0; i < stepsToUndo; i += 1) {
      rule.undo();
    }
    moveHistoryState.value = Object.freeze(moveHistoryState.value.slice(0, targetLength));
    return true;
  }

  function resign(): boolean {
    if (!canResign.value) {
      return false;
    }
    invalidatePendingMove();
    resignedByState.value = playerColorState.value;
    return true;
  }

  function restart(nextOptions?: Readonly<{ playerColor?: Color; level?: AiLevel }>): void {
    const requestedLevel = nextOptions?.level;
    if (
      requestedLevel !== undefined &&
      engineStatusState.value === 'ready' &&
      !isAiLevelAvailable(requestedLevel, humanReadyState.value)
    ) {
      return;
    }

    invalidatePendingMove();

    if (nextOptions?.playerColor !== undefined) {
      playerColorState.value = nextOptions.playerColor;
    }
    if (requestedLevel !== undefined) {
      levelState.value = requestedLevel;
      levelExplicitlySelected = true;
    } else if (
      engineStatusState.value === 'ready' &&
      !isAiLevelAvailable(levelState.value, humanReadyState.value)
    ) {
      levelState.value = defaultAiLevel(humanReadyState.value);
    }

    resignedByState.value = null;
    rule.clear();
    moveHistoryState.value = Object.freeze([]);
    if (engineStatusState.value === 'ready' && isCurrentLevelAvailable.value) {
      errorInfoState.value = null;
    }

    if (
      engineStatusState.value === 'ready' &&
      isCurrentLevelAvailable.value &&
      playerColorState.value === 'white'
    ) {
      void requestAiMoveInternal();
    }
  }

  function setLevel(next: AiLevel): void {
    if (
      engineStatusState.value === 'ready' &&
      !isAiLevelAvailable(next, humanReadyState.value)
    ) {
      return;
    }
    levelState.value = next;
    levelExplicitlySelected = true;
  }

  async function retryMove(): Promise<void> {
    if (!canRetryMove.value) {
      return;
    }
    await requestAiMoveInternal();
  }

  function toggleDead(index: number): boolean {
    if (!canMarkDead.value) {
      return false;
    }
    return rule.toggleDead(index);
  }

  function confirmScoring(): boolean {
    if (!canConfirm.value) {
      return false;
    }
    return rule.confirmScoring();
  }

  function reopenScoring(): boolean {
    if (!canReopen.value) {
      return false;
    }
    return rule.reopenScoring();
  }

  function cancelPending(): void {
    sessionVersion += 1;
    abortActiveMove();
    abortActiveHealth();
  }

  onScopeDispose(() => {
    cancelPending();
  });

  if (options.autoCheckHealth !== false) {
    void checkHealth();
  }

  return {
    board: rule.board,
    numbers: rule.numbers,
    previousBoard: rule.previousBoard,
    nextColor: rule.nextColor,
    captures: rule.captures,
    actionCount: rule.actionCount,
    consecutivePasses: rule.consecutivePasses,
    lastAction: rule.lastAction,
    lastMove: rule.lastMove,
    moves,
    phase,
    rulePhase: rule.phase,
    dead: rule.dead,
    deadCount: rule.deadCount,
    score: rule.score,
    estimate: rule.estimate,
    playerColor,
    aiColor,
    level,
    humanReady,
    isCurrentLevelAvailable,
    hasStartedGame,
    engineStatus,
    aiTurnStatus,
    errorInfo,
    resignedBy,
    isPlayerTurn,
    isAiTurn,
    isAiThinking,
    isBoardLocked,
    canUndo,
    canPass,
    canResign,
    canRestart,
    canMarkDead,
    canConfirm,
    canReopen,
    canRetryMove,
    canRetryHealth,
    checkHealth,
    place,
    pass,
    undo,
    resign,
    restart,
    setLevel,
    retryMove,
    toggleDead,
    confirmScoring,
    reopenScoring,
    cancelPending,
  };
}
