/**
 * 指导棋建议：**按需、只读、单发**的一手参考。
 *
 * 不变量（改动前请先读这一节）：
 * 1. 只在玩家自己能被建议时提供；本模块没有任何落子／停着／保存入口，
 *    建议只用于「显示」，落不落子完全由玩家点棋盘决定。
 * 2. 建议与「请求那一刻的局面指纹」绑定：着手历史、对局设置（让子/贴目）、
 *    棋局 ID 任一变化，已在途的请求立即中断、已显示的建议立即作废，
 *    迟到的响应一律丢弃——绝不让上一手的建议停在棋盘上。
 * 3. 同一时刻最多一个在途请求：新请求先中断旧的，避免服务端排队与结果错配；
 *    迟到的旧结果绝不会覆盖新的。
 * 4. `null` 是合法建议（停一手），必须与「还没有建议」区分开。
 * 5. 请求里的 `aiColor`（当上下文存在时）永远是**对局中 KataGo 一方的颜色**，
 *    不是被建议的一方，否则玩家自己的停着会被服务端算成机器的连续停着。
 * 6. 旧档（`setup` 未定义，`moveContext === undefined`）按「只双停终局」处理：
 *    必须原样透传缺省上下文，绝不补默认 `setup`+`aiColor`（见 `suggestionClient`）。
 */

import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import type { ComputedRef, ShallowRef } from 'vue';

import { KataGoApiError, isAbortError } from '../api/katagoClient';
import type { AiMoveContext } from '../domain/aiGameRules';
import { createSuggestionPort, type SuggestionPort, type SuggestionRequest } from '../api/suggestionClient';

/** 建议最多接受的着手数（与服务端 `MAX_MOVES` 对齐）。 */
export const MAX_SUGGESTION_MOVES = 1000;

/** 对局阶段（与 `useAiGame.phase` 同义，此处只关心「还能不能落子」）。 */
export type SuggestionPhase = 'playing' | 'finished' | 'confirmed' | 'resigned';

/** 引擎状态（与 `useAiGame.engineStatus` 同义）。 */
export type SuggestionEngineStatus = 'idle' | 'checking' | 'ready' | 'initializing' | 'unavailable';

/** 一次建议的上下文快照，由调用方从对局会话里读出来。 */
export type SuggestionContext = Readonly<{
  /** 当前棋局 ID；用于区分「换了一局」，没有持久化会话时可为 `null`。 */
  gameId: string | null;
  moves: readonly (number | null)[];
  /**
   * `useAiGame.moveContext` 原样透传：
   * - 有 `setup` 的对局 → `{ setup, aiColor }`（`aiColor` 是**对局中 KataGo 一方的颜色**）；
   * - 旧档（没有 `setup`）→ `undefined`，表示只认双停终局，不补默认设置。
   */
  context: AiMoveContext | undefined;
  phase: SuggestionPhase;
  /** 是否轮到玩家落子。 */
  isPlayerTurn: boolean;
  /** 现在是否真的能落子（被存档冲突/保存中/引擎不可用锁住时为 `false`）。 */
  boardLocked: boolean;
  engineStatus: SuggestionEngineStatus;
}>;

/** 现在不能给建议的原因；`null` 表示可以请求。 */
export type SuggestionBlockedReason =
  | 'not-playing'
  | 'ai-turn'
  | 'engine-unavailable'
  | 'board-locked'
  | 'history-too-long';

export type Suggestion = Readonly<{
  /** 建议落点；`null` 表示建议停一手。 */
  move: number | null;
  /** 建议所属局面指纹；与当前指纹不一致即视为过期（正常不会出现，作双重保险）。 */
  positionKey: string;
}>;

export type SuggestionError = Readonly<{
  code: string;
  message: string;
}>;

export type SuggestionStatus = 'idle' | 'loading' | 'ready' | 'error';

/** 一次请求的结果：便于调用方（和测试）区分「真的没建议」与「被丢弃」。 */
export type SuggestionOutcome = 'ready' | 'error' | 'blocked' | 'discarded';

export type UseMoveSuggestionOptions = Readonly<{
  /** 读取当前对局状态：请求时读一次，其响应式变化用于判定建议是否过期。 */
  context: () => SuggestionContext;
  /** 数据通道；缺省走 `/api/katago/move`。 */
  port?: SuggestionPort;
}>;

export type MoveSuggestionSession = Readonly<{
  status: ShallowRef<SuggestionStatus>;
  suggestion: ShallowRef<Suggestion | null>;
  error: ShallowRef<SuggestionError | null>;
  blockedReason: ComputedRef<SuggestionBlockedReason | null>;
  /** 现在可以点「请求建议」（被阻断或正在思考时为 `false`）。 */
  canRequest: ComputedRef<boolean>;
  /** 是否有在途请求。 */
  busy: ComputedRef<boolean>;
  /** 按需请求一次建议；已过期/被中断时返回 `discarded`，不会抛错也不会改动棋局。 */
  request: () => Promise<SuggestionOutcome>;
  /** 丢弃当前建议（不请求新的一手）。 */
  dismiss: () => void;
}>;

/**
 * 局面指纹：棋局 + 对局上下文 + 完整着手历史。
 *
 * - 用完整历史（而不只是手数与最近一手）是为了让「换了一局但手数相同」也一定失配；
 *   长度上限 1000，拼接成本可忽略。
 * - 上下文只取 `setup`/`aiColor` 的取值：旧档为 `undefined`，与任何显式设置都不同，
 *   换局或设置变化都能立即失配。
 */
export function suggestionPositionKey(context: SuggestionContext): string {
  const { gameId, moves } = context;
  const settings = context.context === undefined
    ? 'legacy'
    : `${context.context.setup.handicap}/${context.context.setup.komi}/${context.context.aiColor}`;
  return `${gameId ?? '-'}|${settings}|${moves.length}:${moves.join(',')}`;
}

export function useMoveSuggestion(options: UseMoveSuggestionOptions): MoveSuggestionSession {
  const port = options.port ?? createSuggestionPort();
  const readContext = options.context;

  /** 请求代次：每次作废都自增，用于丢弃迟到的响应。 */
  let requestToken = 0;
  let activeController: AbortController | null = null;

  const status = shallowRef<SuggestionStatus>('idle');
  const suggestion = shallowRef<Suggestion | null>(null);
  const error = shallowRef<SuggestionError | null>(null);

  const snapshot = computed(readContext);
  const positionKey = computed(() => suggestionPositionKey(snapshot.value));

  const blockedReason = computed<SuggestionBlockedReason | null>(() => {
    const state = snapshot.value;
    if (state.phase !== 'playing') {
      return 'not-playing';
    }
    if (!state.isPlayerTurn) {
      return 'ai-turn';
    }
    if (state.engineStatus !== 'ready') {
      return 'engine-unavailable';
    }
    if (state.boardLocked) {
      return 'board-locked';
    }
    if (state.moves.length >= MAX_SUGGESTION_MOVES) {
      return 'history-too-long';
    }
    return null;
  });

  const busy = computed(() => status.value === 'loading');
  // 思考中按钮不可点（避免无意义的重复请求）；编程调用 `request()` 仍可中断并取代在途请求。
  const canRequest = computed(() => blockedReason.value === null && status.value !== 'loading');

  /** 作废当前建议并中断在途请求；不清任何棋局状态。 */
  function invalidate(): void {
    requestToken += 1;
    if (activeController !== null) {
      const controller = activeController;
      activeController = null;
      controller.abort();
    }
    status.value = 'idle';
    suggestion.value = null;
    error.value = null;
  }

  /** 响应是否仍然属于「当前这次请求 + 当前局面」。 */
  function isCurrent(token: number, controller: AbortController, key: string): boolean {
    return token === requestToken && !controller.signal.aborted && key === positionKey.value;
  }

  function describeError(cause: unknown): SuggestionError {
    if (cause instanceof KataGoApiError) {
      return Object.freeze({ code: cause.code, message: cause.message });
    }
    return Object.freeze({
      code: 'UNKNOWN_ERROR',
      message: '这次没能取到建议（本地服务无响应），可稍后重试；你的棋局没有变化。',
    });
  }

  async function request(): Promise<SuggestionOutcome> {
    if (blockedReason.value !== null) {
      return 'blocked';
    }
    const state = snapshot.value;
    const key = positionKey.value;
    // 新请求直接取代在途的那一个：先作废旧代次并中断它，服务端永远只处理最新一手。
    invalidate();
    const token = requestToken;
    const controller = new AbortController();
    activeController = controller;
    status.value = 'loading';

    const payload: SuggestionRequest = Object.freeze({
      moves: Object.freeze([...state.moves]),
      context: state.context === undefined
        ? undefined
        : Object.freeze({ setup: state.context.setup, aiColor: state.context.aiColor }),
    });

    try {
      const move = await port.requestSuggestion(payload, controller.signal);
      if (!isCurrent(token, controller, key)) {
        return 'discarded';
      }
      activeController = null;
      suggestion.value = Object.freeze({ move, positionKey: key });
      status.value = 'ready';
      return 'ready';
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(token, controller, key)) {
        return 'discarded';
      }
      activeController = null;
      error.value = describeError(cause);
      status.value = 'error';
      return 'error';
    }
  }

  // 局面/设置/棋局一变，旧建议立刻失效（包括仍在途的请求）。
  watch(positionKey, () => invalidate());
  // 变成「不该给建议」时也立刻收起，避免留下一条对应不上的推荐。
  watch(
    () => blockedReason.value,
    (reason) => {
      if (reason !== null) {
        invalidate();
      }
    },
  );

  onScopeDispose(() => invalidate());

  return {
    status,
    suggestion,
    error,
    blockedReason,
    canRequest,
    busy,
    request,
    dismiss: invalidate,
  };
}
