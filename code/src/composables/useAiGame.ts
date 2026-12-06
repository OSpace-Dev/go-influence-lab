/**
 * 人机对局会话（支持多局 SQLite 存档、串行保存与修订号防覆盖）。
 *
 * 核心不变量：
 * - **唯一写入者与串行存档**：前端是唯一写入者；所有快照 PUT / 元信息 PATCH 必须按当前
 *   `gameId` + 最新 `revision` 串行提交，绝不并发覆盖。
 * - **显式开局才建记录**：不在进入工作区时自动 POST 建空局；用户点击「新开一局」才创建独立
 *   `GameRecord`，点击「继续上局 / 打开某局」才通过 `GET /api/games/:id` 载入。
 * - **先存后算，算完再存**：玩家落子 / 停着后，先把包含玩家手的快照 PUT 持久化，成功拿到新
 *   `revision` 后再请求 KataGo 应手；AI 返回合法着法后立即再次 PUT 持久化。
 * - **AI 中断恢复仅在打开该局时**：打开停在 AI 回合的棋局时，先完整恢复盘面，若引擎就绪且
 *   档位可用则恢复请求 AI；不在后台为其他存档触发应手。
 * - **409 修订冲突绝不静默覆盖**：一旦收到 409，进入 `conflict` 状态并锁定继续写入与 AI
 *   请求，提示用户「重新载入」以同步服务器最新进度。
 * - **退出/切换防串写**：切换棋局、开新局、退出工作区或销毁时递增 `sessionVersion`、清空
 *   待写队列并中止在途请求，迟到的保存响应或 AI 应手绝不串写到其他棋局。
 */

import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

import {
  createGamesAdapter,
  GamesApiError,
  type GameRecord,
  type GameResult,
  type GameSnapshot,
  type GamesAdapter,
} from '../api/gamesClient';
import {
  createKataGoAdapter,
  isAbortError,
  KataGoApiError,
  type AiLevel,
  type KataGoAdapter,
} from '../api/katagoClient';
import {
  aiRuleSetup, DEFAULT_AI_SETUP, gameTurnColor, oppositeGameColor, type AiGameSetup, type AiMoveContext, type ScoringReason,
} from '../domain/aiGameRules';
import type { Board, Color, Move } from '../domain/board';
import type { RuleAction } from '../domain/rules';
import { defaultAiLevel, isAiLevelAvailable } from '../ui/aiLevels';
import { failureMessage, type AreaScore, type RulePhase } from '../ui/rulePresentation';
import { useRuleGame, type RuleOutcome } from './useRuleGame';

export type AiGamePhase = RulePhase | 'resigned';

export type EngineStatus = 'idle' | 'checking' | 'ready' | 'initializing' | 'unavailable';

export type AiTurnStatus = 'idle' | 'thinking' | 'error';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

export type AiErrorInfo = Readonly<{
  code: string;
  message: string;
}>;

export type SaveErrorInfo = Readonly<{
  code: string;
  message: string;
  isConflict: boolean;
}>;

export type AiMoveOutcome =
  | RuleOutcome
  | Readonly<{
      ok: false;
      reason:
        | 'locked'
        | 'resigned'
        | 'engine-unavailable'
        | 'level-unavailable'
        | 'no-game'
        | 'save-blocked'
        | 'conflict';
    }>;

export interface UseAiGameOptions {
  adapter?: KataGoAdapter;
  gamesAdapter?: GamesAdapter;
  /** 仅在明确用于无存档的单局测试或回退场景时可设为 false；默认 true。 */
  persistenceEnabled?: boolean;
  initialPlayerColor?: Color;
  initialLevel?: AiLevel;
  /** 是否在创建会话时自动发起一次健康检查；默认 true。 */
  autoCheckHealth?: boolean;
  /** 每当当前棋局记录被创建、加载、保存或更新元信息时通知外部（例如同步列表）。 */
  onRecordSynced?: (record: GameRecord) => void;
}

export type NewAiGameOptions = Readonly<{ playerColor?: Color; level?: AiLevel; setup?: AiGameSetup }>;

function ruleOpening(setup: AiGameSetup | undefined, playerColor: Color) {
  return setup === undefined ? {} : {
    setup: aiRuleSetup(setup),
    komi: setup.komi,
    autoPassColor: oppositeGameColor(playerColor),
  };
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
  setup: ComputedRef<AiGameSetup>;
  moveContext: ComputedRef<AiMoveContext | undefined>;
  scoringReason: ComputedRef<ScoringReason | null>;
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
  // 持久化与多局元信息
  persistenceEnabled: boolean;
  activeGameId: ComputedRef<string | null>;
  activeRecord: ComputedRef<GameRecord | null>;
  gameTitle: ComputedRef<string>;
  gameRevision: ComputedRef<number | null>;
  gameArchived: ComputedRef<boolean>;
  isLoadingGame: ComputedRef<boolean>;
  isCreatingGame: ComputedRef<boolean>;
  saveStatus: ComputedRef<SaveStatus>;
  saveError: ComputedRef<SaveErrorInfo | null>;
  hasUnsavedChanges: ComputedRef<boolean>;
  isSaving: ComputedRef<boolean>;
  isConflict: ComputedRef<boolean>;
  // 交互派生状态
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
  canRetrySave: ComputedRef<boolean>;
  canReloadGame: ComputedRef<boolean>;
  // 动作
  checkHealth: () => Promise<void>;
  createNewGame: (options?: NewAiGameOptions) => Promise<GameRecord | null>;
  openGame: (id: string) => Promise<GameRecord | null>;
  reloadGame: () => Promise<GameRecord | null>;
  closeGame: () => void;
  renameActiveGame: (nextTitle: string) => Promise<GameRecord | null>;
  setActiveArchived: (archived: boolean) => Promise<GameRecord | null>;
  syncExternalRecord: (record: GameRecord) => void;
  retrySave: () => Promise<boolean>;
  place: (index: number) => AiMoveOutcome;
  pass: () => AiMoveOutcome;
  undo: () => boolean;
  resign: () => boolean;
  restart: (options?: NewAiGameOptions) => void;
  setLevel: (next: AiLevel) => void;
  retryMove: () => Promise<void>;
  toggleDead: (index: number) => boolean;
  confirmScoring: () => boolean;
  reopenScoring: () => boolean;
  cancelPending: () => void;
}>;

function sortedDeadArray(dead: ReadonlySet<number>): readonly number[] {
  return Object.freeze([...dead].sort((a, b) => a - b));
}

export function useAiGame(options: UseAiGameOptions = {}): AiGameSession {
  const adapter = options.adapter ?? createKataGoAdapter();
  const gamesAdapter = options.gamesAdapter ?? createGamesAdapter();
  const persistenceEnabled = options.persistenceEnabled ?? true;
  const onRecordSynced = options.onRecordSynced;
  const playerColorState = shallowRef<Color>(options.initialPlayerColor ?? 'black');
  // A missing setup on a stored record preserves legacy history semantics.
  const setupState = shallowRef<AiGameSetup | undefined>(persistenceEnabled ? undefined : DEFAULT_AI_SETUP);
  const rule = useRuleGame(ruleOpening(setupState.value, playerColorState.value));
  const setup = computed(() => setupState.value ?? DEFAULT_AI_SETUP);
  const levelState = shallowRef<AiLevel>(options.initialLevel ?? 'practice');
  const humanReadyState = shallowRef(false);
  const engineStatusState = shallowRef<EngineStatus>('idle');
  const aiTurnStatusState = shallowRef<AiTurnStatus>('idle');
  const errorInfoState = shallowRef<AiErrorInfo | null>(null);
  const resignedByState = shallowRef<Color | null>(null);
  const moveHistoryState = shallowRef<readonly (number | null)[]>([]);

  // 持久化状态
  const activeRecordState = shallowRef<GameRecord | null>(null);
  const isLoadingGameState = shallowRef(false);
  const isCreatingGameState = shallowRef(false);
  const saveStatusState = shallowRef<SaveStatus>('idle');
  const saveErrorState = shallowRef<SaveErrorInfo | null>(null);
  const hasUnsavedChangesState = shallowRef(false);

  /** 标记是否已由用户显式选定过档位（含传入 initialLevel），决定首次健康检查是否套用默认档位。 */
  let levelExplicitlySelected = options.initialLevel !== undefined;

  /**
   * 单调递增的局面/操作版本号：
   * 每次切换棋局、开新局、重载、关闭、悔棋、认输、重开、取消都会递增，
   * 用于拦截任何迟到的 AI 应手与迟到的加载响应。
   */
  let sessionVersion = 0;

  /**
   * 棋局切换代际号：仅在「换局 / 开新局 / 重载 / 关闭 / 销毁」时递增，
   * 保证上一盘的串行保存队列彻底断链，绝不把旧局快照写入新局。
   */
  let gameEpoch = 0;

  let activeMoveController: AbortController | null = null;
  let activeHealthController: AbortController | null = null;
  let activeLoadController: AbortController | null = null;
  let activeSaveController: AbortController | null = null;

  /** 串行保存状态机：同一时刻最多一个 PUT 在途；若期间又有新改动，则合并为下一次待存快照。 */
  let saveInFlight = false;
  let queuedSnapshot: GameSnapshot | null = null;
  let queuedTriggerAiAfterSave = false;
  let lastFailedSnapshot: GameSnapshot | null = null;
  let lastFailedTriggerAi = false;

  const playerColor = computed(() => playerColorState.value);
  const aiColor = computed(() => oppositeGameColor(playerColorState.value));
  const moveContext = computed(() => setupState.value === undefined ? undefined :
    Object.freeze({ setup: setupState.value, aiColor: aiColor.value }));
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

  const activeRecord = computed(() => activeRecordState.value);
  const activeGameId = computed(() => activeRecordState.value?.id ?? null);
  const gameTitle = computed(() => activeRecordState.value?.title ?? '未打开棋局');
  const gameRevision = computed(() => activeRecordState.value?.revision ?? null);
  const gameArchived = computed(() => activeRecordState.value?.archived ?? false);
  const isLoadingGame = computed(() => isLoadingGameState.value);
  const isCreatingGame = computed(() => isCreatingGameState.value);
  const saveStatus = computed(() => saveStatusState.value);
  const saveError = computed(() => saveErrorState.value);
  const hasUnsavedChanges = computed(() => hasUnsavedChangesState.value);
  const isSaving = computed(() => saveStatusState.value === 'saving');
  const isConflict = computed(() => saveStatusState.value === 'conflict');

  const phase = computed<AiGamePhase>(() =>
    resignedByState.value !== null ? 'resigned' : rule.phase.value,
  );

  const hasOpenGame = computed(() => !persistenceEnabled || activeRecordState.value !== null);

  const hasStartedGame = computed(
    () =>
      activeRecordState.value !== null ||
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

  /** 是否被存档异常阻塞进一步落子/发 AI（避免在未确认持久化或 409 冲突时继续推进）。 */
  const isPersistenceBlocked = computed(
    () =>
      persistenceEnabled &&
      (activeRecordState.value === null ||
        isLoadingGameState.value ||
        isCreatingGameState.value ||
        saveStatusState.value === 'saving' ||
        saveStatusState.value === 'error' ||
        saveStatusState.value === 'conflict'),
  );

  /**
   * 棋盘是否禁止落子：非进行中、轮到 AI、AI 思考中、服务未就绪/不可用、
   * 当前档位不可用、未打开棋局或保存受阻时均锁定。
   * 注意：数子标死阶段（finished）仍允许点棋子标死，由组件结合 `canMarkDead` 区分。
   */
  const isBoardLocked = computed(
    () =>
      !hasOpenGame.value ||
      isPersistenceBlocked.value ||
      !isPlaying.value ||
      !isPlayerTurn.value ||
      isAiThinking.value ||
      engineStatusState.value !== 'ready' ||
      !isCurrentLevelAvailable.value,
  );

  /**
   * 最后一个玩家行动的下标；没有玩家行动则返回 -1。让子不占手数。
   */
  const lastPlayerActionIndex = computed(() => {
    const last = moveHistoryState.value.length - 1;
    if (last < 0) return -1;
    return gameTurnColor(setup.value, last) === playerColorState.value ? last : last - 1;
  });

  const canUndo = computed(
    () =>
      hasOpenGame.value &&
      !isConflict.value &&
      !isLoadingGameState.value &&
      phase.value !== 'resigned' &&
      lastPlayerActionIndex.value >= 0,
  );

  const canPass = computed(() => !isBoardLocked.value && rule.canPass.value);
  const canResign = computed(
    () =>
      hasOpenGame.value &&
      !isConflict.value &&
      !isLoadingGameState.value &&
      isPlaying.value &&
      (!persistenceEnabled || !isSaving.value) &&
      engineStatusState.value === 'ready',
  );
  const canRestart = computed(
    () =>
      !isCreatingGameState.value &&
      (rule.actionCount.value > 0 ||
        resignedByState.value !== null ||
        aiTurnStatusState.value !== 'idle' ||
        activeRecordState.value !== null),
  );

  const canMarkDead = computed(
    () => hasOpenGame.value && !isConflict.value && !isLoadingGameState.value && phase.value === 'finished',
  );
  const canConfirm = computed(
    () => hasOpenGame.value && !isConflict.value && !isLoadingGameState.value && phase.value === 'finished',
  );
  const canReopen = computed(
    () => hasOpenGame.value && !isConflict.value && !isLoadingGameState.value && phase.value === 'confirmed',
  );
  const canRetryMove = computed(
    () =>
      hasOpenGame.value &&
      !isPersistenceBlocked.value &&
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
  const canRetrySave = computed(
    () =>
      persistenceEnabled &&
      activeRecordState.value !== null &&
      saveStatusState.value === 'error' &&
      !saveInFlight,
  );
  const canReloadGame = computed(
    () =>
      persistenceEnabled &&
      activeRecordState.value !== null &&
      !isLoadingGameState.value,
  );

  function buildCurrentSnapshot(): GameSnapshot {
    let result: GameResult = null;
    if (resignedByState.value !== null) {
      result = 'resigned';
    } else if (rule.phase.value === 'confirmed') {
      result = 'scored';
    }
    return Object.freeze({
      moves: Object.freeze([...moveHistoryState.value]),
      dead: sortedDeadArray(rule.dead.value),
      result,
    });
  }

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

  function abortActiveLoad(): void {
    if (activeLoadController !== null) {
      activeLoadController.abort();
      activeLoadController = null;
    }
  }

  function abortActiveSave(): void {
    if (activeSaveController !== null) {
      activeSaveController.abort();
      activeSaveController = null;
    }
    saveInFlight = false;
    queuedSnapshot = null;
    queuedTriggerAiAfterSave = false;
    lastFailedSnapshot = null;
    lastFailedTriggerAi = false;
  }

  function invalidatePendingMove(): void {
    sessionVersion += 1;
    abortActiveMove();
    aiTurnStatusState.value = 'idle';
    if (engineStatusState.value === 'ready' && isCurrentLevelAvailable.value) {
      errorInfoState.value = null;
    }
  }

  function resetEpoch(): void {
    gameEpoch += 1;
    sessionVersion += 1;
    abortActiveMove();
    abortActiveLoad();
    abortActiveSave();
    aiTurnStatusState.value = 'idle';
  }

  function applyRecordToBoard(record: GameRecord): boolean {
    const restored = rule.restore({
      moves: record.snapshot.moves,
      dead: record.snapshot.dead,
      confirmed: record.snapshot.result === 'scored',
    }, ruleOpening(record.setup, record.playerColor));
    if (!restored) {
      return false;
    }
    setupState.value = record.setup;
    playerColorState.value = record.playerColor;
    levelState.value = record.level;
    levelExplicitlySelected = true;
    moveHistoryState.value = Object.freeze([...record.snapshot.moves]);
    resignedByState.value = record.snapshot.result === 'resigned' ? record.playerColor : null;
    activeRecordState.value = record;
    saveStatusState.value = 'saved';
    saveErrorState.value = null;
    hasUnsavedChangesState.value = false;
    aiTurnStatusState.value = 'idle';

    if (engineStatusState.value === 'ready') {
      if (!isAiLevelAvailable(record.level, humanReadyState.value)) {
        errorInfoState.value = {
          code: 'HUMAN_LEVEL_UNAVAILABLE',
          message:
            '当前棋局所选档位依赖的拟人模型未就绪，已保留盘面供查看；不能静默替换档位，请重新检查服务或另开「挑战」新局。',
        };
      } else {
        errorInfoState.value = null;
      }
    }
    return true;
  }

  function shouldTriggerAiNow(): boolean {
    return (
      hasOpenGame.value &&
      !isPersistenceBlocked.value &&
      isPlaying.value &&
      isAiTurn.value &&
      engineStatusState.value === 'ready' &&
      isCurrentLevelAvailable.value &&
      aiTurnStatusState.value !== 'thinking'
    );
  }

  /**
   * 串行保存快照到后端：
   * - 若已有 PUT 在途，合并最新快照并排队等待当前 PUT 完成后再发下一次 PUT；
   * - 永远读取当前 `activeRecordState.value.revision`，绝不发过期修订；
   * - 409 冲突时立即停止队列，进入 `conflict` 状态并提示重新载入；
   * - 保存成功且 `triggerAiAfterSave` 为 true 且当前仍轮到 AI 时，再发起 KataGo 应手请求。
   */
  async function flushSaveQueue(epoch: number): Promise<boolean> {
    if (!persistenceEnabled) {
      return true;
    }
    if (saveInFlight) {
      return false;
    }

    let allSucceeded = true;

    while (queuedSnapshot !== null) {
      if (epoch !== gameEpoch) {
        return false;
      }
      const record = activeRecordState.value;
      if (record === null) {
        queuedSnapshot = null;
        queuedTriggerAiAfterSave = false;
        return false;
      }

      const snapshotToSave = queuedSnapshot;
      const triggerAi = queuedTriggerAiAfterSave;
      queuedSnapshot = null;
      queuedTriggerAiAfterSave = false;

      saveInFlight = true;
      saveStatusState.value = 'saving';
      saveErrorState.value = null;
      hasUnsavedChangesState.value = true;

      const controller = new AbortController();
      activeSaveController = controller;

      try {
        const updated = await gamesAdapter.saveSnapshot(
          record.id,
          record.revision,
          snapshotToSave,
          controller.signal,
        );

        if (epoch !== gameEpoch || controller.signal.aborted) {
          return false;
        }

        activeSaveController = null;
        saveInFlight = false;
        activeRecordState.value = updated;
        lastFailedSnapshot = null;
        lastFailedTriggerAi = false;
        onRecordSynced?.(updated);

        // 若保存期间没有新的改动排队，则标记为已保存。
        if (queuedSnapshot === null) {
          saveStatusState.value = 'saved';
          saveErrorState.value = null;
          hasUnsavedChangesState.value = false;

          if (triggerAi && shouldTriggerAiNow()) {
            void requestAiMoveInternal();
          }
        }
      } catch (cause) {
        if (epoch !== gameEpoch || controller.signal.aborted || isAbortError(cause)) {
          return false;
        }

        activeSaveController = null;
        saveInFlight = false;
        allSucceeded = false;

        // 保存失败时丢弃后续排队，记录最新快照供用户显式「重试保存」或「重新载入」。
        lastFailedSnapshot = queuedSnapshot ?? snapshotToSave;
        lastFailedTriggerAi = queuedTriggerAiAfterSave || triggerAi;
        queuedSnapshot = null;
        queuedTriggerAiAfterSave = false;

        if (cause instanceof GamesApiError && cause.isConflict) {
          saveStatusState.value = 'conflict';
          saveErrorState.value = {
            code: cause.code,
            message: cause.message,
            isConflict: true,
          };
          hasUnsavedChangesState.value = true;
          // 冲突时中止任何 AI 请求，等待用户重新载入。
          invalidatePendingMove();
        } else if (cause instanceof GamesApiError) {
          saveStatusState.value = 'error';
          saveErrorState.value = {
            code: cause.code,
            message: cause.message,
            isConflict: false,
          };
          hasUnsavedChangesState.value = true;
        } else {
          saveStatusState.value = 'error';
          saveErrorState.value = {
            code: 'SAVE_FAILED',
            message: '保存棋局失败，当前盘面未确认入库，请重试保存或重新载入。',
            isConflict: false,
          };
          hasUnsavedChangesState.value = true;
        }
        return false;
      }
    }

    return allSucceeded;
  }

  function scheduleSnapshotSave(triggerAiAfterSave: boolean): void {
    if (!persistenceEnabled) {
      if (triggerAiAfterSave && shouldTriggerAiNow()) {
        void requestAiMoveInternal();
      }
      return;
    }

    if (activeRecordState.value === null || saveStatusState.value === 'conflict') {
      return;
    }

    queuedSnapshot = buildCurrentSnapshot();
    queuedTriggerAiAfterSave = triggerAiAfterSave;
    hasUnsavedChangesState.value = true;

    const currentEpoch = gameEpoch;
    if (!saveInFlight) {
      void flushSaveQueue(currentEpoch);
    }
  }

  async function retrySave(): Promise<boolean> {
    if (!canRetrySave.value) {
      return false;
    }
    const snapshot = lastFailedSnapshot ?? buildCurrentSnapshot();
    const triggerAi = lastFailedTriggerAi || (isPlaying.value && isAiTurn.value);
    queuedSnapshot = snapshot;
    queuedTriggerAiAfterSave = triggerAi;
    return flushSaveQueue(gameEpoch);
  }

  async function requestAiMoveInternal(): Promise<void> {
    if (!shouldTriggerAiNow()) {
      return;
    }

    abortActiveMove();
    const requestVersion = ++sessionVersion;
    const requestEpoch = gameEpoch;
    const controller = new AbortController();
    activeMoveController = controller;
    aiTurnStatusState.value = 'thinking';
    errorInfoState.value = null;

    const snapshotMoves = [...moveHistoryState.value];
    const snapshotLevel = levelState.value;

    try {
      const reply = await adapter.requestMove(snapshotMoves, snapshotLevel, controller.signal, moveContext.value);

      // 过期、换局或已取消的响应绝不落盘。
      if (
        requestVersion !== sessionVersion ||
        requestEpoch !== gameEpoch ||
        controller.signal.aborted
      ) {
        return;
      }

      activeMoveController = null;

      if (!isPlaying.value || !isAiTurn.value || saveStatusState.value === 'conflict') {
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

      // AI 响应落盘后，单独串行保存这一手。
      scheduleSnapshotSave(false);
    } catch (error) {
      if (
        requestVersion !== sessionVersion ||
        requestEpoch !== gameEpoch ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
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

        // 仅在尚未打开/开始棋局时，按服务能力套用默认档位；
        // 已打开的存档或已开始的棋局绝不静默替换档位。
        if (!hasStartedGame.value) {
          if (!levelExplicitlySelected) {
            levelState.value = defaultAiLevel(result.humanReady);
          } else if (!isAiLevelAvailable(levelState.value, result.humanReady)) {
            levelState.value = defaultAiLevel(result.humanReady);
          }
        }

        if (hasOpenGame.value && !isCurrentLevelAvailable.value) {
          errorInfoState.value = {
            code: 'HUMAN_LEVEL_UNAVAILABLE',
            message:
              '当前棋局所选档位依赖的拟人模型未就绪，不能静默替换为其他档位；请重新检查服务或另开「挑战」新局。',
          };
          return;
        }

        errorInfoState.value = null;
        // 仅对当前已打开的那一局恢复 AI 回合；未打开棋局时绝不自动发请求。
        if (shouldTriggerAiNow()) {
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

  async function createNewGame(
    createOptions?: NewAiGameOptions,
  ): Promise<GameRecord | null> {
    const nextColor = createOptions?.playerColor ?? playerColorState.value;
    const nextSetup = createOptions?.setup ?? DEFAULT_AI_SETUP;
    const requestedLevel = createOptions?.level ?? levelState.value;
    const effectiveLevel =
      engineStatusState.value === 'ready' && !isAiLevelAvailable(requestedLevel, humanReadyState.value)
        ? defaultAiLevel(humanReadyState.value)
        : requestedLevel;

    if (!persistenceEnabled) {
      restart({ playerColor: nextColor, level: effectiveLevel, setup: nextSetup });
      return null;
    }

    resetEpoch();
    const currentEpoch = gameEpoch;
    isCreatingGameState.value = true;
    saveErrorState.value = null;

    const controller = new AbortController();
    activeLoadController = controller;

    try {
      const created = await gamesAdapter.createGame(
        { playerColor: nextColor, level: effectiveLevel, setup: nextSetup },
        controller.signal,
      );
      if (currentEpoch !== gameEpoch || controller.signal.aborted) {
        return null;
      }
      activeLoadController = null;
      isCreatingGameState.value = false;

      if (created.setup?.handicap !== nextSetup.handicap || created.setup.komi !== nextSetup.komi ||
          !applyRecordToBoard(created)) {
        saveStatusState.value = 'error';
        saveErrorState.value = {
          code: 'INVALID_SNAPSHOT',
          message: '新建棋局返回了异常的初始盘面，请重试。',
          isConflict: false,
        };
        return null;
      }

      onRecordSynced?.(created);

      // 若按开局设置轮到 AI，记录创建成功后立即请求其第一手。
      if (shouldTriggerAiNow()) {
        void requestAiMoveInternal();
      }
      return created;
    } catch (cause) {
      if (currentEpoch !== gameEpoch || controller.signal.aborted || isAbortError(cause)) {
        return null;
      }
      activeLoadController = null;
      isCreatingGameState.value = false;
      saveStatusState.value = 'error';
      saveErrorState.value =
        cause instanceof GamesApiError
          ? { code: cause.code, message: cause.message, isConflict: cause.isConflict }
          : { code: 'CREATE_FAILED', message: '新建棋局失败，请稍后重试。', isConflict: false };
      return null;
    }
  }

  async function openGame(id: string): Promise<GameRecord | null> {
    if (!persistenceEnabled) {
      return null;
    }

    resetEpoch();
    const currentEpoch = gameEpoch;
    isLoadingGameState.value = true;
    saveErrorState.value = null;

    const controller = new AbortController();
    activeLoadController = controller;

    try {
      const record = await gamesAdapter.getGame(id, controller.signal);
      if (currentEpoch !== gameEpoch || controller.signal.aborted) {
        return null;
      }
      activeLoadController = null;
      isLoadingGameState.value = false;

      if (!applyRecordToBoard(record)) {
        saveStatusState.value = 'error';
        saveErrorState.value = {
          code: 'INVALID_SNAPSHOT',
          message: '该棋局存档包含无法重放的着手记录，无法打开。',
          isConflict: false,
        };
        return null;
      }

      onRecordSynced?.(record);

      // 打开该局且当前停在 AI 回合时，才恢复 AI 应手计算。
      if (shouldTriggerAiNow()) {
        void requestAiMoveInternal();
      }
      return record;
    } catch (cause) {
      if (currentEpoch !== gameEpoch || controller.signal.aborted || isAbortError(cause)) {
        return null;
      }
      activeLoadController = null;
      isLoadingGameState.value = false;
      saveStatusState.value = 'error';
      saveErrorState.value =
        cause instanceof GamesApiError
          ? { code: cause.code, message: cause.message, isConflict: cause.isConflict }
          : { code: 'LOAD_FAILED', message: '载入棋局失败，请稍后重试。', isConflict: false };
      return null;
    }
  }

  async function reloadGame(): Promise<GameRecord | null> {
    const id = activeRecordState.value?.id;
    if (!id) {
      return null;
    }
    return openGame(id);
  }

  function closeGame(): void {
    resetEpoch();
    activeRecordState.value = null;
    isLoadingGameState.value = false;
    isCreatingGameState.value = false;
    resignedByState.value = null;
    setupState.value = persistenceEnabled ? undefined : DEFAULT_AI_SETUP;
    rule.restore({ moves: [] }, ruleOpening(setupState.value, playerColorState.value));
    moveHistoryState.value = Object.freeze([]);
    saveStatusState.value = 'idle';
    saveErrorState.value = null;
    hasUnsavedChangesState.value = false;
    if (engineStatusState.value === 'ready') {
      errorInfoState.value = null;
    }
  }

  async function renameActiveGame(nextTitle: string): Promise<GameRecord | null> {
    const record = activeRecordState.value;
    const trimmed = nextTitle.trim();
    if (!persistenceEnabled || record === null || trimmed === '' || trimmed === record.title) {
      return null;
    }
    if (saveInFlight || saveStatusState.value === 'conflict') {
      return null;
    }

    const currentEpoch = gameEpoch;
    try {
      const updated = await gamesAdapter.patchGame(record.id, {
        revision: record.revision,
        title: trimmed,
      });
      if (currentEpoch !== gameEpoch || activeRecordState.value?.id !== updated.id) {
        return null;
      }
      activeRecordState.value = updated;
      saveErrorState.value = null;
      onRecordSynced?.(updated);
      return updated;
    } catch (cause) {
      if (currentEpoch !== gameEpoch) {
        return null;
      }
      if (cause instanceof GamesApiError && cause.isConflict) {
        saveStatusState.value = 'conflict';
        saveErrorState.value = {
          code: cause.code,
          message: cause.message,
          isConflict: true,
        };
        invalidatePendingMove();
      } else {
        saveErrorState.value =
          cause instanceof GamesApiError
            ? { code: cause.code, message: cause.message, isConflict: false }
            : { code: 'RENAME_FAILED', message: '修改棋局名称失败，请稍后重试。', isConflict: false };
      }
      return null;
    }
  }

  async function setActiveArchived(archived: boolean): Promise<GameRecord | null> {
    const record = activeRecordState.value;
    if (!persistenceEnabled || record === null || record.archived === archived) {
      return null;
    }
    if (saveInFlight || saveStatusState.value === 'conflict') {
      return null;
    }

    const currentEpoch = gameEpoch;
    try {
      const updated = await gamesAdapter.patchGame(record.id, {
        revision: record.revision,
        archived,
      });
      if (currentEpoch !== gameEpoch || activeRecordState.value?.id !== updated.id) {
        return null;
      }
      activeRecordState.value = updated;
      saveErrorState.value = null;
      onRecordSynced?.(updated);
      return updated;
    } catch (cause) {
      if (currentEpoch !== gameEpoch) {
        return null;
      }
      if (cause instanceof GamesApiError && cause.isConflict) {
        saveStatusState.value = 'conflict';
        saveErrorState.value = {
          code: cause.code,
          message: cause.message,
          isConflict: true,
        };
        invalidatePendingMove();
      } else {
        saveErrorState.value =
          cause instanceof GamesApiError
            ? { code: cause.code, message: cause.message, isConflict: false }
            : {
                code: 'ARCHIVE_FAILED',
                message: archived ? '归档棋局失败，请稍后重试。' : '恢复棋局失败，请稍后重试。',
                isConflict: false,
              };
      }
      return null;
    }
  }

  /** 当列表侧完成了当前局的改名/归档，保持当前会话里的 revision/title/archived 同步。 */
  function syncExternalRecord(record: GameRecord): void {
    if (activeRecordState.value?.id !== record.id) {
      return;
    }
    if (record.revision >= activeRecordState.value.revision) {
      activeRecordState.value = record;
    }
  }

  function guardPlayerAction(): AiMoveOutcome | null {
    if (persistenceEnabled && activeRecordState.value === null) {
      return { ok: false, reason: 'no-game' };
    }
    if (saveStatusState.value === 'conflict') {
      return { ok: false, reason: 'conflict' };
    }
    if (persistenceEnabled && (saveStatusState.value === 'saving' || saveStatusState.value === 'error')) {
      return { ok: false, reason: 'save-blocked' };
    }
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

    // 先保存玩家这一手，保存成功后再请求 AI 应手。
    scheduleSnapshotSave(isPlaying.value && isAiTurn.value);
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

    // 若双方连续停着进入待确认数子，只保存草稿，不请求 AI 应手。
    scheduleSnapshotSave(isPlaying.value && isAiTurn.value);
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
    scheduleSnapshotSave(false);
    return true;
  }

  function resign(): boolean {
    if (!canResign.value) {
      return false;
    }
    invalidatePendingMove();
    resignedByState.value = playerColorState.value;
    scheduleSnapshotSave(false);
    return true;
  }

  function restart(nextOptions?: NewAiGameOptions): void {
    if (persistenceEnabled) {
      // 持久化模式下「重开/新局」必须新建独立记录，绝不覆盖旧局。
      void createNewGame(nextOptions);
      return;
    }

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
    setupState.value = nextOptions?.setup ?? DEFAULT_AI_SETUP;
    rule.restore({ moves: [] }, ruleOpening(setupState.value, playerColorState.value));
    moveHistoryState.value = Object.freeze([]);
    if (engineStatusState.value === 'ready' && isCurrentLevelAvailable.value) {
      errorInfoState.value = null;
    }

    if (shouldTriggerAiNow()) {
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
    const changed = rule.toggleDead(index);
    if (changed) {
      scheduleSnapshotSave(false);
    }
    return changed;
  }

  function confirmScoring(): boolean {
    if (!canConfirm.value) {
      return false;
    }
    const ok = rule.confirmScoring();
    if (ok) {
      scheduleSnapshotSave(false);
    }
    return ok;
  }

  function reopenScoring(): boolean {
    if (!canReopen.value) {
      return false;
    }
    const ok = rule.reopenScoring();
    if (ok) {
      scheduleSnapshotSave(false);
    }
    return ok;
  }

  function cancelPending(): void {
    gameEpoch += 1;
    sessionVersion += 1;
    abortActiveMove();
    abortActiveHealth();
    abortActiveLoad();
    abortActiveSave();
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
    setup,
    moveContext,
    scoringReason: rule.scoringReason,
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
    persistenceEnabled,
    activeGameId,
    activeRecord,
    gameTitle,
    gameRevision,
    gameArchived,
    isLoadingGame,
    isCreatingGame,
    saveStatus,
    saveError,
    hasUnsavedChanges,
    isSaving,
    isConflict,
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
    canRetrySave,
    canReloadGame,
    checkHealth,
    createNewGame,
    openGame,
    reloadGame,
    closeGame,
    renameActiveGame,
    setActiveArchived,
    syncExternalRecord,
    retrySave,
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
